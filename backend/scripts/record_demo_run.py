"""Record one real analysis run on the demo sources, so the demo campaign can show it in the Laboratory.

Run from backend/ (makes real model and embedding calls, a few dozen at most):
    PYTHONPATH=. .venv/Scripts/python scripts/record_demo_run.py

Needs DATABASE_URL, DATABASE_URL_ADMIN and the provider keys. It creates a throwaway workspace, loads the demo, opens
four recent sources again (their pain points are removed and they are marked unread), and analyses those four with the
server's default settings while every other source keeps its themes. That is the case the grouping agent exists for:
new pain points arriving next to themes that already exist. The workspace is always deleted afterwards.

The run's trace is written to data/demo/recorded_run.json. Ids of demo sources and themes are stored as placeholders
(@resource:<key>, @theme:<key>) that app/demo.py swaps for the ids of the campaign it loads into; any other id (a pain
point, or a theme the run created) stays as recorded. Read the file before committing it.
"""

import json
import pathlib
import sys
from datetime import datetime, timezone
from uuid import uuid4

import psycopg

from ai_pipeline.analysis.graph import default_deps, run_analysis
from app.api.runs import RUN_NODE, summarize
from app.core import database
from app.core.config import get_settings
from app.demo import DATA, load_definition, load_demo
from app.ingestion.cleaning import content_hash

OUT = DATA / "recorded_run.json"
REOPEN = ["r8", "r9", "r10", "g28"]  # a support ticket, an interview, a survey, and a Malay ticket: all from the last weeks


def demo_ids(conn, campaign, definition: dict) -> tuple[dict[str, str], dict[str, str]]:
    """The demo's keys for the ids this campaign got: sources by content, themes by label."""
    by_hash = {content_hash(r["content"]): r["key"] for r in definition["resources"]}
    by_label = {t["label"]: t["key"] for t in definition["themes"]}
    resources = {str(r["id"]): by_hash[r["content_hash"]]
                 for r in conn.execute("select id, content_hash from resources where campaign_id = %s", (campaign,)).fetchall()}
    themes = {str(t["id"]): by_label[t["label"]]
              for t in conn.execute("select id, label from themes where campaign_id = %s", (campaign,)).fetchall()
              if t["label"] in by_label}
    return resources, themes


def placeholders(value: str, resources: dict[str, str], themes: dict[str, str]) -> str:
    for uid, key in resources.items():
        value = value.replace(uid, f"@resource:{key}")
    for uid, key in themes.items():
        value = value.replace(uid, f"@theme:{key}")
    return value


def main() -> int:
    settings = get_settings()
    if not (settings.database_url and settings.database_url_admin):
        raise SystemExit("DATABASE_URL and DATABASE_URL_ADMIN must be set")
    definition = load_definition()
    user, workspace, run_id = uuid4(), None, str(uuid4())
    database.init_pool()
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Demo recording', 'Demo', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Demo recording') returning id",
                                    (workspace,)).fetchone()["id"]
            load_demo(conn, campaign)
            resources, themes = demo_ids(conn, campaign, definition)
            reopen = [uid for uid, key in resources.items() if key in REOPEN]
            conn.execute("delete from insights where id in (select insight_id from citations where resource_id = any(%s::uuid[]))",
                         (reopen,))
            conn.execute("update resources set analyzed_at = null where id = any(%s::uuid[])", (reopen,))

        deps = default_deps(str(user), str(campaign), run_id)
        batch = settings.analyze_batch_size
        deps.trace(RUN_NODE, "running", input={"resource_ids": reopen, "batch_size": batch})  # what the API writes first
        state = run_analysis(user, campaign, resource_ids=reopen, deps=deps, run_id=run_id, max_resources=batch)
        summary = summarize(state, 0)
        deps.trace(RUN_NODE, "done", output=summary)

        with database.user_tx(user) as conn:
            rows = conn.execute(
                """select node, status, model_used, prompt, input, output, tokens, latency_ms,
                          round(extract(epoch from created_at - min(created_at) over ()) * 1000)::int as at_ms
                   from agent_runs where run_id = %s order by created_at, id""", (run_id,)).fetchall()
            resources, themes = demo_ids(conn, campaign, definition)  # again: the run may have created themes
    finally:
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
        database.close_pool()

    events = json.loads(placeholders(json.dumps([dict(r) for r in rows], ensure_ascii=False), resources, themes))
    record = {
        "_about": "One real analysis run on four demo sources, recorded by scripts/record_demo_run.py. "
                  "app/demo.py loads it into the demo campaign's run history; it is shown as it happened and never re-run.",
        "recorded_at": datetime.now(timezone.utc).date().isoformat(),
        "reopened": REOPEN,
        "events": events,
    }
    OUT.write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    decides = [e for e in events if e["node"] == "decide"]
    tools = [e["output"].get("tool") for e in decides if isinstance(e["output"], dict)]
    fallbacks = [e for e in events if "fallback_from" in json.dumps(e)]
    print(f"{len(events)} events, {sum(e['tokens'] or 0 for e in events)} tokens -> {OUT}")
    print(f"summary: {json.dumps(summary)}")
    print(f"agent steps: {len(decides)}, tools: {tools}, events with a fallback: {len(fallbacks)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
