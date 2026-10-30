"""The campaign export, on a real Neon database. Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set."""

import json
from uuid import uuid4

import psycopg
import pytest

from app.core.auth import AuthUser, current_user
from app.main import app

from tests.test_report_api import settings, world  # noqa: F401  (a campaign with sources, themes, insights and two cards)

needs_db = pytest.mark.skipif(not (settings.database_url and settings.database_url_admin), reason="DATABASE_URL and DATABASE_URL_ADMIN are not set")


def export(world):
    return world.get(f"/api/v1/campaigns/{world.world.campaign}/export")


@needs_db
def test_the_export_is_a_json_file_named_after_the_campaign(world):
    r = export(world)
    assert r.status_code == 200
    assert r.headers["content-disposition"] == 'attachment; filename="c-export.json"'
    assert r.headers["content-type"].startswith("application/json")
    assert json.loads(r.text)["campaign"]["name"] == "C"


@needs_db
def test_it_holds_what_the_analysis_produced_with_counts(world):
    body = export(world).json()
    assert body["counts"] == {"segments": 2, "sources": 3, "themes": 2, "pain_points": 4, "roadmap": 2, "prds": 0}
    assert [s["name"] for s in body["segments"]] == ["Enterprise", "Free"]  # heaviest first
    assert [t["label"] for t in body["themes"]] == ["Slow export", "Onboarding gaps"]
    assert [r["title"] for r in body["roadmap"]] == ["Fix export", "Metric glossary"]
    assert body["roadmap"][0]["theme"] == "Slow export" and body["roadmap"][0]["ice_score"] == 200
    assert body["exported_at"] and "originals" in body["about"]


@needs_db
def test_every_pain_point_carries_its_quote_and_where_it_came_from(world):
    pain_points = export(world).json()["pain_points"]
    timeout = next(p for p in pain_points if p["pain_point"].startswith("Export times out"))
    assert timeout["theme"] == "Slow export" and timeout["segment"] == "Enterprise" and timeout["severity"] == 5
    assert timeout["quotes"] == [{"quote": q["quote"], "source": "Maya interview"} for q in timeout["quotes"]] and len(timeout["quotes"]) == 1
    assert all(p["quotes"] for p in pain_points)  # each is backed by a verified quote


@needs_db
def test_the_sources_are_listed_without_their_full_text(world):
    sources = export(world).json()["sources"]
    assert {s["title"] for s in sources} == {"Maya interview", "Tom ticket", "Pending upload"}
    assert all("content" not in s and s["characters"] > 0 for s in sources)
    assert {s["status"] for s in sources} == {"approved", "staged"}


@needs_db
def test_prds_come_with_the_card_they_were_written_for(world):
    w = world.world
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("insert into prds (roadmap_item_id, content, markdown, jira_issue_key) values (%s, '{}'::jsonb, '# Fix export', 'SYN-1')", (w.r1,))
    prds = export(world).json()["prds"]
    assert len(prds) == 1 and prds[0]["roadmap_item"] == "Fix export" and prds[0]["markdown"] == "# Fix export" and prds[0]["jira_issue_key"] == "SYN-1"


@needs_db
def test_any_member_can_download_it_and_a_stranger_cannot(world):
    w = world.world
    viewer = uuid4()
    with psycopg.connect(settings.database_url_admin) as admin:
        ws = admin.execute("select workspace_id from campaigns where id = %s", (w.campaign,)).fetchone()[0]
        admin.execute("insert into workspace_members (workspace_id, user_id, role) values (%s, %s, 'viewer')", (ws, viewer))
    app.dependency_overrides[current_user] = lambda: AuthUser(id=viewer)
    assert export(world).status_code == 200
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    assert export(world).status_code == 404


@needs_db
def test_a_campaign_with_nothing_in_it_exports_empty_lists(world):
    w = world.world
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from roadmap_items where campaign_id = %s", (w.campaign,))
        admin.execute("delete from insights where campaign_id = %s", (w.campaign,))
        admin.execute("delete from resources where campaign_id = %s", (w.campaign,))
    counts = export(world).json()["counts"]
    assert counts["sources"] == counts["pain_points"] == counts["roadmap"] == counts["prds"] == 0
