"""Rebuild frontend/src/landing/sample.json: the frozen answers the landing page shows in place of screenshots.

The landing page draws the real dashboard, report, chart, board and executive-report components. Those need data, and the page
is public, so it must not call the API (a 401 there would send a visitor to /login). This script gets the data once, from the
real API, so the sample is exactly what the app returns for the built-in demo sandbox ("Ledgerly", an invented finance app):

  1. make a throwaway user, workspace and campaign;
  2. load the demo sandbox into the campaign (no model calls);
  3. read the overview, themes, roadmap, executive report and the charts the landing page uses;
  4. delete the workspace and print the throwaway user's id (delete it from the auth service afterwards).

Run from backend/ (so the settings read .env) with PYTHONPATH=. :
    PYTHONPATH=. python scripts/build_landing_sample.py
The password is random and never printed or saved.
"""

import json
import secrets
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "frontend" / "src" / "landing" / "sample.json"
EMAIL = "landing-sample@example.com"
TOP = 8  # themes kept for the problem-space table
CLICKABLE = 6  # themes on the clickable chart; each gets its own filtered second chart


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import psycopg

    from app.core.config import get_settings
    from scripts import seed_demo_account as base

    password = secrets.token_urlsafe(14)
    with psycopg.connect(get_settings().database_url_admin, autocommit=True) as admin:
        user_id = base.ensure_user(admin, EMAIL, password)
        session = base.Session(EMAIL, password)
        try:
            ws = session.request("POST", "/api/v1/workspaces", json={"name": "Landing sample", "company": "Ledgerly", "industry": "Finance software", "domain": "Personal finance app", "target_audience": "People who budget", "owner_role": "Product manager"})
            try:
                data = collect(session, ws["id"])
            finally:
                admin.execute("delete from workspaces where id = %s", (ws["id"],))
        finally:
            session.close()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB)")
    print(f"throwaway auth user to delete: {user_id}")


def collect(session, workspace_id: str) -> dict:
    campaign = session.request("POST", "/api/v1/campaigns", json={"workspace_id": workspace_id, "name": "Ledgerly", "goal": "Why do people stop using the app after the first month?", "segments": []})
    cid = campaign["id"]
    session.request("POST", f"/api/v1/campaigns/{cid}/demo")
    get = lambda path, **kw: session.request("GET", f"/api/v1/campaigns/{cid}/{path}", **kw)  # noqa: E731

    overview = get("overview")
    themes = sorted(get("themes"), key=lambda t: -t["business_impact"])[:TOP]
    roadmap = get("roadmap")
    report = get("executive-report")
    matrix = get("opportunity-matrix")

    def chart(spec: dict) -> dict:
        return session.request("POST", f"/api/v1/campaigns/{cid}/charts/run", json={"spec": spec})

    by_theme = chart({"type": "bar", "x": "theme", "y": "impact", "limit": CLICKABLE, "title": "Themes by weighted pain points"})
    segment_spec = {"type": "stacked_bar", "x": "segment", "split_by": "sentiment", "title": "Sentiment by customer segment"}
    by_segment = {"": chart(segment_spec)}
    for label in by_theme["result"]["x"]:
        by_segment[label] = chart({**segment_spec, "filters": [{"field": "theme", "values": [label]}], "title": f"Sentiment by customer segment: {label}"})

    return {
        "campaign": campaign["name"],
        "overview": overview,
        "themes": themes,
        "roadmap": roadmap,
        "report": report,
        "matrix": matrix,
        "charts": {"byTheme": by_theme, "bySegment": by_segment},
    }


if __name__ == "__main__":
    main()
