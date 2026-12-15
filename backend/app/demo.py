"""The demo sandbox: a small, finished campaign loaded from files, with no LLM calls.

data/demo/demo.json holds invented interviews, tickets and surveys (English and Malay) with the pain points, themes and
roadmap an analysis run would produce. data/demo/embeddings.json.gz holds their vectors, built once by
scripts/build_demo_embeddings.py, so search and chat work on the demo as on real data. Text without a stored vector is
loaded without one: it simply does not turn up in similarity search.

data/demo/recorded_run.json is one real analysis run on four demo sources, recorded by scripts/record_demo_run.py. It
is loaded as the run history of the campaign's "Main" workflow, so the Laboratory shows every step the pipeline took and
each close call the grouping agent settled with a tool call. It is shown as recorded and never re-run.
"""

import gzip
import hashlib
import json
import re
from pathlib import Path
from uuid import uuid4

from pgvector import Vector
from psycopg.types.json import Jsonb

from ai_pipeline.analysis import scoring
from ai_pipeline.analysis.theme_nodes import EVIDENCE_SQL, score_themes
from app.ingestion.chunking import chunk_text
from app.ingestion.cleaning import content_hash

DATA = Path(__file__).resolve().parent.parent / "data" / "demo"
SUMMARY_CHARS = 200
DAY_SPREAD = 1.2  # days between demo sources, so the dashboard has a recent past to compare
RUN_HOURS_AGO = 2  # the recorded run is placed this long before the demo is loaded
PLACEHOLDER = re.compile(r"@(resource|theme):(\w+)")

# The workflow the Laboratory starts a campaign with (frontend/src/lib/workflow/starter.ts), saved so the recorded run
# has an Analyse step to belong to.
STARTER_WORKFLOW = {
    "v": 1,
    "nodes": [
        {"id": "source-1", "type": "source", "position": {"x": 0, "y": 280},
         "config": {"mode": "all", "resource_ids": [], "segment_ids": [], "source_types": [], "languages": []}},
        {"id": "analyse-1", "type": "analyse", "position": {"x": 300, "y": 280},
         "config": {"join_similarity": None, "new_similarity": None, "agent_max_steps": None, "batch_size": None, "roadmap": True}},
        {"id": "themes-1", "type": "themes", "position": {"x": 600, "y": 0}, "config": {"limit": 8, "measure": "impact"}},
        {"id": "roadmap-1", "type": "roadmap", "position": {"x": 960, "y": 0},
         "config": {"horizons": ["now", "next", "later"], "limit": 10}},
        {"id": "chart-1", "type": "chart", "position": {"x": 600, "y": 320},
         "config": {"spec": {"type": "stacked_bar", "x": "segment", "y": "insights", "split_by": "sentiment", "filters": [],
                             "limit": 8, "title": "Sentiment by customer segment"}}},
        {"id": "forecast-1", "type": "forecast", "position": {"x": 600, "y": 640},
         "config": {"metric": "insights", "theme_id": None, "segment_id": None, "horizon_weeks": 4, "narrative": False}},
    ],
    "edges": [
        {"id": "link-1", "source": "source-1", "target": "analyse-1"},
        {"id": "link-2", "source": "analyse-1", "target": "themes-1"},
        {"id": "link-3", "source": "themes-1", "target": "roadmap-1"},
        {"id": "link-4", "source": "analyse-1", "target": "chart-1"},
        {"id": "link-5", "source": "analyse-1", "target": "forecast-1"},
    ],
}


class DemoError(Exception):
    """The campaign cannot take the demo (it already has data)."""


def text_key(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]


def load_definition() -> dict:
    return json.loads((DATA / "demo.json").read_text(encoding="utf-8"))


def load_recorded_run() -> dict | None:
    path = DATA / "recorded_run.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def load_embeddings() -> dict[str, list[float]]:
    path = DATA / "embeddings.json.gz"
    if not path.exists():
        return {}
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        return json.load(handle)


def embedded_texts(definition: dict) -> list[str]:
    """Every text that gets a vector: resource chunks and insight summaries, in a stable order."""
    texts: list[str] = []
    for resource in definition["resources"]:
        texts.extend(chunk.content for chunk in chunk_text(resource["content"]))
    texts.extend(insight["summary"] for insight in definition["insights"])
    return list(dict.fromkeys(texts))


def _summary(text: str) -> str:
    flat = " ".join(text.split())
    if len(flat) <= SUMMARY_CHARS:
        return flat
    return flat[:SUMMARY_CHARS].rsplit(" ", 1)[0] + "..."


def _vector(vectors: dict[str, list[float]], text: str):
    found = vectors.get(text_key(text))
    return Vector(found) if found else None


def load_demo(conn, campaign_id) -> dict:
    """Fill an empty campaign with the demo and return the counts. Runs inside the caller's transaction."""
    taken = conn.execute(
        "select (select count(*) from resources where campaign_id = %(c)s) + (select count(*) from insights where campaign_id = %(c)s)"
        " + (select count(*) from themes where campaign_id = %(c)s) as n", {"c": campaign_id}).fetchone()["n"]
    if taken:
        raise DemoError("The demo can only be loaded into a campaign that has no sources yet")

    definition = load_definition()
    vectors = load_embeddings()

    segments: dict[str, str] = {
        row["name"].lower(): row["id"]
        for row in conn.execute("select id, name from segments where campaign_id = %s", (campaign_id,)).fetchall()
    }
    for segment in definition["segments"]:
        if segment["name"].lower() not in segments:
            segments[segment["name"].lower()] = conn.execute(
                "insert into segments (campaign_id, name, tier, weight, description) values (%s, %s, %s, %s, %s) returning id",
                (campaign_id, segment["name"], segment["tier"], segment["weight"], segment["description"]),
            ).fetchone()["id"]

    count = len(definition["resources"])
    resources: dict[str, dict] = {}
    for position, resource in enumerate(definition["resources"]):
        segment_id = segments.get(resource["segment"].lower()) if resource["segment"] else None
        age_days = resource.get("age_days", (count - position) * DAY_SPREAD)
        text = resource["content"]
        resource_id = conn.execute(
            """insert into resources (campaign_id, title, source_type, content, summary, language, segment_id, content_hash,
                                      pii_redacted, status, analyzed_at, created_at)
               values (%(c)s, %(title)s, %(type)s, %(content)s, %(summary)s, %(lang)s, %(seg)s, %(hash)s, true, 'approved',
                       now(), now() - make_interval(secs => %(age)s))
               returning id""",
            {"c": campaign_id, "title": resource["title"], "type": resource["source_type"], "content": text,
             "summary": _summary(text), "lang": resource["language"], "seg": segment_id, "hash": content_hash(text),
             "age": age_days * 86400},
        ).fetchone()["id"]
        chunk_rows = []
        for chunk in chunk_text(text):
            chunk_id = conn.execute(
                """insert into resource_chunks (resource_id, chunk_index, content, start_offset, end_offset, embedding)
                   values (%s, %s, %s, %s, %s, %s) returning id""",
                (resource_id, chunk.index, chunk.content, chunk.start, chunk.end, _vector(vectors, chunk.content)),
            ).fetchone()["id"]
            chunk_rows.append((chunk_id, chunk.start, chunk.end))
        resources[resource["key"]] = {"id": resource_id, "text": text, "chunks": chunk_rows, "age": age_days}

    themes: dict[str, str] = {}
    for theme in definition["themes"]:
        themes[theme["key"]] = conn.execute(
            "insert into themes (campaign_id, label, description, color_code) values (%s, %s, %s, %s) returning id",
            (campaign_id, theme["label"], theme["description"], theme["color"]),
        ).fetchone()["id"]

    for insight in definition["insights"]:
        source = resources[insight["resource"]]
        segment_id = segments.get(insight["segment"].lower()) if insight["segment"] else None
        insight_id = conn.execute(
            """insert into insights (campaign_id, theme_id, segment_id, use_case, summary_text, severity, sentiment, kind,
                                     confidence_score, embedding, created_at, occurred_at)
               values (%(c)s, %(theme)s, %(seg)s, %(use)s, %(summary)s, %(sev)s, %(sent)s, %(kind)s, %(conf)s, %(emb)s,
                       now() - make_interval(secs => %(age)s), now() - make_interval(secs => %(age)s))
               returning id""",
            {"c": campaign_id, "theme": themes[insight["theme"]], "seg": segment_id, "use": insight["use_case"],
             "summary": insight["summary"], "sev": insight["severity"], "sent": insight["sentiment"], "kind": insight["kind"],
             "conf": 0.9, "emb": _vector(vectors, insight["summary"]), "age": source["age"] * 86400},
        ).fetchone()["id"]
        start = source["text"].index(insight["quote"])  # a quote that is not in the text is a bug in demo.json
        end = start + len(insight["quote"])
        chunk_id = next((cid for cid, s, e in source["chunks"] if s <= start and end <= e), None)
        conn.execute(
            "insert into citations (insight_id, resource_id, chunk_id, text_snippet, start_offset, end_offset) values (%s, %s, %s, %s, %s, %s)",
            (insight_id, source["id"], chunk_id, insight["quote"], start, end),
        )

    score_themes(conn, campaign_id)
    roadmap = _build_roadmap(conn, campaign_id, definition, themes)
    _load_recorded_run(conn, campaign_id, {k: str(v["id"]) for k, v in resources.items()}, {k: str(v) for k, v in themes.items()})
    return {"resources": count, "insights": len(definition["insights"]), "themes": len(themes), "roadmap_items": roadmap}


def _build_roadmap(conn, campaign_id, definition: dict, themes: dict[str, str]) -> int:
    """One roadmap item per problem theme, scored with the same formulas the analysis run uses."""
    plans = {themes[t["key"]]: t for t in definition["themes"] if t.get("roadmap", True)}
    scored: dict[str, dict] = {}
    for row in conn.execute(EVIDENCE_SQL, (campaign_id,)).fetchall():
        plan = plans.get(row["id"])
        if plan is None or not row["mentions"]:
            continue
        impact = scoring.impact_score(float(row["business_impact"]))
        confidence = scoring.confidence_score(row["sources"], row["mentions"], float(row["cohesion"]) if row["cohesion"] is not None else None)
        scored[str(row["id"])] = {"plan": plan, "impact": impact, "confidence": confidence, "ease": plan["ease"],
                                  "ice": scoring.ice(impact, confidence, plan["ease"])}
    horizon = scoring.horizons({tid: s["ice"] for tid, s in scored.items()})
    for tid, s in scored.items():
        conn.execute(
            """insert into roadmap_items (campaign_id, theme_id, title, description, horizon, impact_score, confidence_score, ease_score)
               values (%s, %s, %s, %s, %s, %s, %s, %s)""",
            (campaign_id, tid, s["plan"]["title"], s["plan"]["plan"], horizon[tid], s["impact"], s["confidence"], s["ease"]),
        )
    return len(scored)


def _analyse_step(conn, campaign_id) -> dict | None:
    """The workflow step a recorded run belongs to: the first Analyse step of a saved workflow ("Main" first),
    or the starter workflow saved as "Main". None when "Main" exists but has no Analyse step."""
    workflows = conn.execute(
        "select id, name, doc from canvases where campaign_id = %s and kind = 'workflow' order by (name = 'Main') desc, created_at",
        (campaign_id,)).fetchall()
    for workflow in workflows:
        step = next((n["id"] for n in workflow["doc"].get("nodes", []) if n.get("type") == "analyse"), None)
        if step:
            return {"workflow_id": str(workflow["id"]), "node_id": step}
    if any(w["name"] == "Main" for w in workflows):
        return None
    workflow_id = conn.execute(
        "insert into canvases (campaign_id, kind, name, doc) values (%s, 'workflow', 'Main', %s) returning id",
        (campaign_id, Jsonb(STARTER_WORKFLOW))).fetchone()["id"]
    return {"workflow_id": str(workflow_id), "node_id": "analyse-1"}


def _load_recorded_run(conn, campaign_id, resources: dict[str, str], themes: dict[str, str]) -> int:
    """Insert the recorded run's events under a new run id, timed as recorded and starting RUN_HOURS_AGO before now."""
    recorded = load_recorded_run()
    if not recorded or not recorded["events"]:
        return 0
    ids = {"resource": resources, "theme": themes}
    events = json.loads(PLACEHOLDER.sub(lambda m: ids[m[1]].get(m[2], m[0]), json.dumps(recorded["events"])))
    origin = _analyse_step(conn, campaign_id)
    run_id = str(uuid4())
    for event in events:
        given = event["input"]
        if event["node"] == "run" and event["status"] == "running" and origin and isinstance(given, dict):
            given = {**given, "origin": origin}
        conn.execute(
            """insert into agent_runs (campaign_id, run_id, node, status, model_used, prompt, input, output, tokens, latency_ms,
                                       created_at)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now() - make_interval(hours => %s) + make_interval(secs => %s))""",
            (campaign_id, run_id, event["node"], event["status"], event["model_used"], event["prompt"],
             Jsonb(given) if given is not None else None, Jsonb(event["output"]) if event["output"] is not None else None,
             event["tokens"] or 0, event["latency_ms"], RUN_HOURS_AGO, event["at_ms"] / 1000),
        )
    return len(events)
