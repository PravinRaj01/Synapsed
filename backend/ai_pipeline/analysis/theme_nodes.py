"""Graph nodes that turn embedded insights into themes, scores and roadmap items.

cluster -> name_themes -> score -> roadmap. Each node commits its own work, so a failure part-way
leaves valid data: an insight that could not be placed stays unthemed and is simply not counted.
"""

import json
import logging
import re
from collections import Counter, defaultdict

from pgvector import Vector

from ai_pipeline.analysis import scoring
from ai_pipeline.analysis.clustering import Candidate, Decision, decide
from ai_pipeline.analysis.nodes import traced
from ai_pipeline.analysis.state import Deps, RunState
from ai_pipeline.context import context_lines, product_context
from ai_pipeline.providers import AllProvidersFailed, Completion, parse_json_reply
from ai_pipeline.telemetry import record_completion
from app.core.config import get_settings
from app.core.database import user_tx

logger = logging.getLogger("synapsed.themes")

THEME_COLORS = ["#6366f1", "#ec4899", "#f59e0b", "#10b981", "#06b6d4", "#8b5cf6", "#ef4444", "#84cc16", "#f97316", "#14b8a6"]
NEIGHBOURS = 12  # nearest themed pain points looked at per decision
MAX_CANDIDATES = 3
NAME_EXAMPLES = 5
MAX_LABEL = 80
MAX_DESCRIPTION = 300
DEFAULT_EASE = 5
MAX_CARD_TITLE = 80
MAX_CARD_DESCRIPTION = 300

NAMING_PROMPT = """You name themes in customer feedback for a product team. Each theme is a group of similar pain points.
For every theme give a short English "label" (2-6 words, naming the problem, no personal names) and a one-sentence English "description".
If a theme already has a suggested label that fits, keep it.
Reply with ONLY JSON: {"themes": [{"id": ..., "label": ..., "description": ...}]}"""

RENAME_PROMPT = """You name themes in customer feedback for a product team. The earlier labels for these themes were not good names: they were cut off, or read as the start of a sentence.
For every theme give a "label": a noun phrase of 2 to 5 words that names the problem and ends on a noun, for example "Sour smell in hot weather", "Lid that will not close" or "App sync delays". It is never a sentence and never ends on a word like in, and, to, of or the. No personal names.
Reply with ONLY JSON: {"themes": [{"id": ..., "label": ...}]}"""

# Words a name must not end on: it would be a sentence stopped in the middle.
DANGLING_WORDS = frozenset(
    "a an the in on at to for of and or but with by from as into onto over under about than that which when while because if is are was were be been it its their our your my this these those not".split()
)
WHOLE_EXAMPLE_WORDS = 8  # a pain point this short or shorter is used whole as a fallback name

PLAN_PROMPT = """You plan roadmap items for a product team. Each problem theme comes from customer research about the team's own product (see "product").
For every theme give:
- "title": 3-8 words in English naming what the team would change or build in THIS product to address the problem (not a restatement of the problem, no personal names).
- "description": one English sentence on what the product would do and why, from the customer problem.
- "ease": an integer from 1 (a major redesign or long project) to 10 (a small fix), a rough estimate.
If a theme is outside what the product can address, still give the closest honest title, such as "Decide whether to address <problem>".
Reply with ONLY JSON: {"items": [{"id": ..., "title": ..., "description": ..., "ease": ...}]}"""


def _record(state: RunState, action: str):
    def hook(completion: Completion) -> None:
        try:
            with user_tx(state["user_id"]) as conn:
                record_completion(conn, state["campaign_id"], action, completion)
        except Exception:
            logger.warning("Could not record telemetry", exc_info=True)

    return hook


def _record_and_trace(state: RunState, deps: Deps, action: str, node: str):
    """Telemetry, plus a trace event like extraction's, so the Laboratory shows this call and any provider it fell back from."""
    record = _record(state, action)

    def hook(completion: Completion) -> None:
        record(completion)
        deps.trace(node, "done", model_used=f"{completion.provider}:{completion.model}", output=completion.text,
                   input={"fallback_from": completion.failed_before} if completion.failed_before else None,
                   tokens=completion.total_tokens, latency_ms=completion.latency_ms)

    return hook


# ---------------------------------------------------------------- cluster

NEAREST_SQL = """
    select i.theme_id, t.label, i.summary_text, 1 - (i.embedding <=> %(vec)s) as similarity
    from insights i join themes t on t.id = i.theme_id
    where i.campaign_id = %(campaign)s and i.id <> %(self)s and i.embedding is not null
    order by i.embedding <=> %(vec)s
    limit %(n)s
"""


def _group(rows: list[dict]) -> list[Candidate]:
    """Nearest pain points -> candidate themes, best first, with a few example pain points each."""
    by_theme: dict[str, Candidate] = {}
    for row in rows:
        key = str(row["theme_id"])
        if key not in by_theme:
            by_theme[key] = Candidate(key, row["label"], float(row["similarity"]), [])
        by_theme[key].examples.append(row["summary_text"])
    return sorted(by_theme.values(), key=lambda c: -c.similarity)[:MAX_CANDIDATES]


def _nearest(conn, campaign_id: str, vector, exclude: str | None) -> list[Candidate]:
    rows = conn.execute(
        NEAREST_SQL, {"vec": vector, "campaign": campaign_id, "self": exclude, "n": NEIGHBOURS}
    ).fetchall()
    return _group(rows)


def _new_theme(conn, campaign_id: str, label: str | None) -> str:
    existing = conn.execute("select count(*) as n from themes where campaign_id = %s", (campaign_id,)).fetchone()["n"]
    return str(conn.execute(
        "insert into themes (campaign_id, label, color_code) values (%s, %s, %s) returning id",
        (campaign_id, label or "Unnamed theme", THEME_COLORS[existing % len(THEME_COLORS)]),
    ).fetchone()["id"])


@traced("cluster")
def cluster_node(state: RunState, deps: Deps) -> dict:
    """Place each new insight in a theme: by similarity in code, by the agent in the grey zone.

    Every transaction is a few round trips to the database, which add up over a batch, so the insights are read in
    one go and each placement is saved in the same transaction that looks up the next insight's neighbours.
    """
    settings = get_settings()
    options = state.get("options") or {}  # this run's own settings; the server's defaults for anything not given
    join = options.get("join_similarity", settings.cluster_join_similarity)
    new = options.get("new_similarity", settings.cluster_new_similarity)
    max_steps = options.get("agent_max_steps", settings.cluster_agent_max_steps)
    campaign_id, user_id = state["campaign_id"], state["user_id"]
    insight_ids = state.get("insight_ids", [])
    on_completion = _record(state, "clustering")
    new_themes: list[dict] = []
    methods: Counter = Counter()
    errors: list[dict] = []
    placed = 0
    pending: tuple[str, Decision] | None = None  # decided, not yet saved

    def search(query: str) -> list[Candidate]:
        vector = Vector(deps.embed([query])[0])
        with user_tx(user_id) as conn:
            return _nearest(conn, campaign_id, vector, None)

    def fail(insight_id: str, exc: Exception) -> None:
        logger.warning("Could not place insight %s: %s", insight_id, exc)
        errors.append({"resource_id": None, "stage": "cluster", "error": f"insight {insight_id}: {str(exc)[:250]}"})

    def save(conn, insight_id: str, decision: Decision) -> dict | None:
        """Store one placement; returns the theme it started, if any, to be counted once the transaction commits."""
        theme = None
        if decision.action == "join":
            theme_id = decision.theme_id
        else:
            theme_id = _new_theme(conn, campaign_id, decision.label)
            theme = {"id": theme_id, "label": decision.label}
        conn.execute("update insights set theme_id = %s where id = %s", (theme_id, insight_id))
        return theme

    def saved(decision: Decision, theme: dict | None) -> None:
        nonlocal placed
        if theme:
            new_themes.append(theme)
        methods[decision.method] += 1
        placed += 1

    if not insight_ids:
        return {"new_themes": [], "themed_insights": 0, "cluster_methods": {}, "errors": []}
    with user_tx(user_id) as conn:
        rows = {str(r["id"]): r for r in conn.execute(
            "select id, summary_text, embedding from insights where id = any(%s::uuid[])", (list(insight_ids),)
        ).fetchall()}

    for insight_id in insight_ids:
        row = rows.get(str(insight_id))
        try:
            with user_tx(user_id) as conn:
                theme = save(conn, *pending) if pending else None
                candidates = _nearest(conn, campaign_id, row["embedding"], insight_id) if row else []
        except Exception as exc:
            if pending:
                fail(pending[0], exc)
                pending = None
            fail(insight_id, exc)
            continue
        if pending:
            saved(pending[1], theme)
            pending = None
        if row is None:
            fail(insight_id, LookupError("the insight was not found"))
            continue
        try:
            decision = decide(
                row["summary_text"], candidates, join=join, new=new, max_steps=max_steps,
                llm=deps.llm_tools, search=search, trace=deps.trace, on_completion=on_completion,
            )
        except Exception as exc:
            fail(insight_id, exc)
            continue
        pending = (insight_id, decision)

    if pending:
        try:
            with user_tx(user_id) as conn:
                theme = save(conn, *pending)
            saved(pending[1], theme)
        except Exception as exc:
            fail(pending[0], exc)
    return {"new_themes": new_themes, "themed_insights": placed, "cluster_methods": dict(methods), "errors": errors}


# ---------------------------------------------------------------- name_themes

def _bare(text: str) -> str:
    return " ".join(str(text).split()).strip(" .,;:!?-")


def ends_mid_sentence(label: str) -> bool:
    """True when the label stops on a connecting word ("An unpleasant sour smell emerges in"): a sentence cut off, not a name."""
    words = _bare(label).split()
    return bool(words) and words[-1].lower().strip(".,;:!?-") in DANGLING_WORDS


def tidy_label(text: str, limit: int = MAX_LABEL) -> str:
    """`text` as a theme name: one line, no end punctuation, never ending on a connecting word. Too long: cut at the last clause break."""
    text = _bare(text)
    if len(text) > limit:
        head = text[:limit]
        breaks = [m.start() for m in re.finditer(r"[,;:]| - | because | so | when | which ", head)]
        text = head[: breaks[-1]] if breaks else head.rsplit(" ", 1)[0]
    words = _bare(text).split()
    while words and words[-1].lower().strip(".,;:!?-") in DANGLING_WORDS:
        words.pop()
    return _bare(" ".join(words))


def fallback_label(examples: list[str]) -> str:
    """A name from the theme's own pain points when nothing better exists: a whole one (never the first words of a long one), the first that is
    short enough, else the shortest. Only when none fits whole is one cut at a clause break."""
    whole = [t for t in (_bare(e) for e in examples) if len(t.split()) >= 3 and len(t) <= MAX_LABEL and not ends_mid_sentence(t)]
    if whole:
        return next((t for t in whole if len(t.split()) <= WHOLE_EXAMPLE_WORDS), min(whole, key=lambda t: len(t.split())))
    for example in examples:
        if cut := tidy_label(example):
            return cut
    return "Unnamed theme"


def _ask_for_names(state: RunState, deps: Deps, prompt: str, payload: list[dict], action: str) -> dict[str, dict]:
    """One naming call for `payload`'s themes. {theme id: {"label", "description"}} for the ones the model named; {} when it failed."""
    ids = {p["id"] for p in payload}
    named: dict[str, dict] = {}
    try:
        completion = deps.llm([{"role": "system", "content": prompt}, {"role": "user", "content": json.dumps({"themes": payload})}], None)
        _record_and_trace(state, deps, action, "name_themes")(completion)
        for entry in parse_json_reply(completion.text).get("themes", []):
            if isinstance(entry, dict) and str(entry.get("id")) in ids:
                label = " ".join(str(entry.get("label", "")).split())[:MAX_LABEL]
                if label:
                    named[str(entry["id"])] = {
                        "label": label, "description": " ".join(str(entry.get("description", "")).split())[:MAX_DESCRIPTION] or None,
                    }
    except (AllProvidersFailed, ValueError, AttributeError) as exc:
        logger.warning("Theme naming failed, using fallback labels: %s", exc)
        deps.trace("name_themes", "error", output={"error": str(exc)[:300]})
    return named


@traced("name_themes")
def name_themes_node(state: RunState, deps: Deps) -> dict:
    """Name and describe the themes created in this run with one batched call."""
    themes = state.get("new_themes", [])
    if not themes:
        return {}
    with user_tx(state["user_id"]) as conn:
        payload = []
        for theme in themes:
            examples = conn.execute(
                "select summary_text from insights where theme_id = %s order by created_at, summary_text limit %s",  # ties: one run stamps them alike
                (theme["id"], NAME_EXAMPLES),
            ).fetchall()
            payload.append({"id": theme["id"], "suggested_label": theme["label"],
                            "pain_points": [e["summary_text"] for e in examples]})
    named = _ask_for_names(state, deps, NAMING_PROMPT, payload, "theme_naming")
    # A name that is missing, or stops on a connecting word, gets one more try with a stricter prompt before any fallback.
    chosen = {p["id"]: (named.get(p["id"]) or {}).get("label") or p["suggested_label"] or "" for p in payload}
    weak = [p for p in payload if not chosen[p["id"]] or ends_mid_sentence(chosen[p["id"]])]
    if weak and named:  # nothing came back at all: a second call to the same models would not help
        again = _ask_for_names(state, deps, RENAME_PROMPT, [{**p, "earlier_label": chosen[p["id"]]} for p in weak], "theme_naming_retry")
        for theme_id, entry in again.items():
            if not ends_mid_sentence(entry["label"]):
                named[theme_id] = {"label": entry["label"], "description": (named.get(theme_id) or {}).get("description")}
    final: dict[str, str] = {}
    with user_tx(state["user_id"]) as conn:
        for theme, entry in zip(themes, payload):
            result = named.get(theme["id"]) or {}
            offered = [c for c in (result.get("label") or "", theme["label"] or "") if c and not ends_mid_sentence(c) and tidy_label(c)]
            label = tidy_label(offered[0]) if offered else fallback_label(entry["pain_points"])
            if label == "Unnamed theme":  # no pain points to name it from: a trimmed model label is still better than nothing
                label = tidy_label(result.get("label") or "") or label
            final[theme["id"]] = label
            conn.execute("update themes set label = %s, description = %s where id = %s", (label, result.get("description"), theme["id"]))
    return {"new_themes": [{**t, "label": final[t["id"]]} for t in themes]}


# ---------------------------------------------------------------- score

THEME_STATS_SQL = """
    select t.id,
           (select count(*) from insights i where i.theme_id = t.id) as frequency,
           coalesce((select sum(coalesce(s.weight, %(default_weight)s) * i.severity)
                     from insights i left join segments s on s.id = i.segment_id where i.theme_id = t.id), 0) as raw
    from themes t where t.campaign_id = %(campaign)s
"""


def score_themes(conn, campaign_id) -> int:
    """Frequency and Business Impact for every theme in the campaign (impact is relative to the top theme)."""
    rows = conn.execute(
        THEME_STATS_SQL, {"campaign": campaign_id, "default_weight": scoring.DEFAULT_SEGMENT_WEIGHT}
    ).fetchall()
    impacts = scoring.business_impacts({str(r["id"]): float(r["raw"]) for r in rows})
    for r in rows:
        conn.execute(
            "update themes set frequency = %s, business_impact = %s where id = %s",
            (r["frequency"], impacts[str(r["id"])], r["id"]),
        )
    return len(rows)


def prune_empty_themes(conn, campaign_id) -> int:
    """Remove the themes no pain point belongs to any more, which happens when their sources are analysed again.

    Nearest-neighbour search finds pain points, not themes, so an empty theme is never joined again: it would only sit
    on the roadmap with a card of its own. The card goes with it, unless the PM has written a PRD for it: that card
    stays, without a theme. Returns the number of themes removed.
    """
    empty = "select t.id from themes t where t.campaign_id = %(c)s and not exists (select 1 from insights i where i.theme_id = t.id)"
    conn.execute(
        f"""delete from roadmap_items ri where ri.theme_id in ({empty})
              and not exists (select 1 from prds p where p.roadmap_item_id = ri.id)""",
        {"c": campaign_id},
    )
    return conn.execute(f"delete from themes where id in ({empty})", {"c": campaign_id}).rowcount


def refresh_scores(conn, campaign_id) -> int:
    """Recalculate theme scores after something they depend on changed outside an analysis (a source's segment, a
    segment's weight, a source analysed again). Themes left with no pain points are removed first. Roadmap items follow
    their theme's impact; confidence, ease and the PM's horizon are left alone."""
    prune_empty_themes(conn, campaign_id)
    count = score_themes(conn, campaign_id)
    conn.execute(
        """update roadmap_items ri set impact_score = greatest(1, least(10, floor(t.business_impact / 10 + 0.5)::int))
           from themes t where ri.theme_id = t.id and ri.campaign_id = %s""",
        (campaign_id,),
    )
    return count


@traced("score")
def score_node(state: RunState, deps: Deps) -> dict:
    """Frequency and Business Impact for every theme in the campaign (impact is relative to the top theme), after
    removing themes left with no pain points."""
    with user_tx(state["user_id"]) as conn:
        removed = prune_empty_themes(conn, state["campaign_id"])
        return {"scored_themes": score_themes(conn, state["campaign_id"]), "removed_themes": removed}


# ---------------------------------------------------------------- roadmap

EVIDENCE_SQL = """
    select t.id, t.label, t.description, t.business_impact,
           (select count(distinct c.resource_id) from citations c join insights i on i.id = c.insight_id
             where i.theme_id = t.id) as sources,
           (select count(*) from insights i where i.theme_id = t.id) as mentions,
           (select avg(1 - (i.embedding <=> cen.v)) from insights i,
                   (select avg(embedding) as v from insights where theme_id = t.id) cen
             where i.theme_id = t.id) as cohesion
    from themes t where t.campaign_id = %s
"""


def plan_items(llm, themes: list[dict], context: dict, on_completion=None) -> dict[str, dict]:
    """One batched call: a product-framed title and description and an ease estimate for each theme.

    Returns {theme id: {title, description, ease}}; a theme the model skipped or got wrong is simply missing,
    so callers fall back to the theme's own label, description and the default ease. Raises on a provider failure.
    """
    if not themes:
        return {}
    payload = [{"id": t["id"], "theme": t["label"], "description": t["description"]} for t in themes]
    message = {"product": context_lines(context) or "(not described)", "themes": payload}
    completion = llm([{"role": "system", "content": PLAN_PROMPT}, {"role": "user", "content": json.dumps(message)}], None)
    if on_completion:
        on_completion(completion)
    planned: dict[str, dict] = {}
    for entry in parse_json_reply(completion.text).get("items", []):
        if not isinstance(entry, dict) or str(entry.get("id")) not in {t["id"] for t in themes}:
            continue
        title = " ".join(str(entry.get("title", "")).split())[:MAX_CARD_TITLE]
        description = " ".join(str(entry.get("description", "")).split())[:MAX_CARD_DESCRIPTION]
        try:
            ease = scoring.clamp_score(float(entry["ease"]))
        except (KeyError, TypeError, ValueError):
            ease = None
        planned[str(entry["id"])] = {"title": title or None, "description": description or None, "ease": ease}
    return planned


def _plan_new_items(state: RunState, deps: Deps, themes: list[dict], context: dict) -> dict[str, dict]:
    """plan_items for the themes that have no card yet; a failure leaves the fallbacks in place."""
    try:
        return plan_items(deps.llm, themes, context, _record_and_trace(state, deps, "roadmap_plan", "roadmap"))
    except (AllProvidersFailed, ValueError, AttributeError) as exc:
        logger.warning("Roadmap planning failed, using theme labels and ease %s: %s", DEFAULT_EASE, exc)
        deps.trace("roadmap", "error", output={"error": str(exc)[:300]})
        return {}


@traced("roadmap")
def roadmap_node(state: RunState, deps: Deps) -> dict:
    """One roadmap item per theme: ICE from impact, evidence and an estimated ease.

    New items are placed Now / Next / Later by tercile of ICE across the campaign. Items that already
    exist keep their horizon and ease (the PM may have moved them) and only get fresh impact and confidence.
    A run that asked to leave the roadmap alone skips this step.
    """
    if (state.get("options") or {}).get("roadmap") is False:
        return {"roadmap_created": 0, "roadmap_updated": 0}
    with user_tx(state["user_id"]) as conn:
        context = product_context(conn, state["campaign_id"])
        themes = [dict(r, id=str(r["id"])) for r in conn.execute(EVIDENCE_SQL, (state["campaign_id"],)).fetchall() if r["mentions"]]
        existing = {
            str(r["theme_id"]): r
            for r in conn.execute(
                "select id, theme_id, ease_score from roadmap_items where campaign_id = %s and theme_id is not null",
                (state["campaign_id"],),
            ).fetchall()
        }
    planned = _plan_new_items(state, deps, [t for t in themes if t["id"] not in existing], context)

    scored: dict[str, dict] = {}
    for t in themes:
        impact = scoring.impact_score(float(t["business_impact"]))
        confidence = scoring.confidence_score(t["sources"], t["mentions"], float(t["cohesion"]) if t["cohesion"] is not None else None)
        ease = existing[t["id"]]["ease_score"] if t["id"] in existing else (planned.get(t["id"], {}).get("ease") or DEFAULT_EASE)
        scored[t["id"]] = {"impact": impact, "confidence": confidence, "ease": ease, "ice": scoring.ice(impact, confidence, ease)}
    horizon = scoring.horizons({tid: s["ice"] for tid, s in scored.items()})

    created = updated = 0
    with user_tx(state["user_id"]) as conn:
        for t in themes:
            s = scored[t["id"]]
            if t["id"] in existing:
                conn.execute(
                    "update roadmap_items set impact_score = %s, confidence_score = %s where id = %s",
                    (s["impact"], s["confidence"], existing[t["id"]]["id"]),
                )
                updated += 1
            else:
                plan = planned.get(t["id"], {})
                conn.execute(
                    """insert into roadmap_items (campaign_id, theme_id, title, description, horizon,
                                                  impact_score, confidence_score, ease_score)
                       values (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    (state["campaign_id"], t["id"], plan.get("title") or t["label"],
                     plan.get("description") or t["description"] or t["label"], horizon[t["id"]],
                     s["impact"], s["confidence"], s["ease"]),
                )
                created += 1
    return {"roadmap_created": created, "roadmap_updated": updated}
