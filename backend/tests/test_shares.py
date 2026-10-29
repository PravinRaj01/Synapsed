"""Read-only share links: create, list, open without signing in, expire, revoke. Runs on a real Neon database with the
summary model faked; skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set. The test workspace is deleted afterwards."""

from uuid import uuid4

import psycopg
import pytest

from app.api.shares import hash_token
from app.core.auth import AuthUser, current_user
from app.main import app

from tests.test_executive import model, needs_db  # noqa: F401
from tests.test_report_api import settings, world  # noqa: F401


def links(world):
    return f"/api/v1/campaigns/{world.world.campaign}/share-links"


def create(world, **body):
    return world.post(links(world), json=body)


def token_of(created):
    return created.json()["url"].rsplit("/shared/", 1)[1]


@needs_db
def test_a_link_is_created_once_and_listed_without_its_token(world, model):
    made = create(world)
    assert made.status_code == 201
    body = made.json()
    assert "/shared/" in body["url"] and body["active"] and body["revoked_at"] is None
    listed = world.get(links(world)).json()
    assert [row["id"] for row in listed] == [body["id"]]
    assert "url" not in listed[0] and token_of(made) not in str(listed)
    with psycopg.connect(settings.database_url_admin) as admin:
        stored = admin.execute("select token_hash from share_links where id = %s", (body["id"],)).fetchone()[0]
    assert stored == hash_token(token_of(made)) and stored != token_of(made)  # only the hash is kept


@needs_db
def test_anyone_with_the_link_reads_the_frozen_report(world, model):
    w = world.world
    token = token_of(create(world))
    with psycopg.connect(settings.database_url_admin) as admin:  # the live data moves on after the link was made
        admin.execute("insert into insights (campaign_id, theme_id, summary_text, severity) values (%s, %s, 'later', 3)", (w.campaign, w.t_export))
    app.dependency_overrides.pop(current_user)  # a visitor is not signed in
    opened = world.get(f"/api/v1/shared/{token}")
    assert opened.status_code == 200
    body = opened.json()
    assert body["report"]["campaign"] == "C" and body["report"]["numbers"]["insights"] == 4  # not 5
    assert body["report"]["summary"].startswith("Customers mostly raised Slow export")
    assert opened.headers["cache-control"] == "no-store" and "noindex" in opened.headers["x-robots-tag"]
    assert body["expires_at"] > body["shared_at"]


@needs_db
def test_opening_a_link_tells_the_campaign_once_a_day(world, model):
    w = world.world
    token = token_of(create(world))
    app.dependency_overrides.pop(current_user)
    for _ in range(3):
        assert world.get(f"/api/v1/shared/{token}").status_code == 200
    with psycopg.connect(settings.database_url_admin) as admin:
        rows = admin.execute("select title, link from notifications where campaign_id = %s and kind = 'info'", (w.campaign,)).fetchall()
        opened_at = admin.execute("select last_opened_at from share_links where token_hash = %s", (hash_token(token),)).fetchone()[0]
    assert rows == [("Your shared report was opened", "/roadmap/executive-report")] and opened_at is not None


@needs_db
def test_unknown_expired_and_revoked_links_are_all_not_found(world, model):
    campaign = world.world.campaign
    first, second = create(world), create(world)
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("update share_links set expires_at = now() - interval '1 minute' where id = %s", (first.json()["id"],))
    revoked = world.delete(f"{links(world)}/{second.json()['id']}")
    assert revoked.status_code == 204
    app.dependency_overrides.pop(current_user)
    assert world.get(f"/api/v1/shared/{token_of(first)}").status_code == 404  # expired
    assert world.get(f"/api/v1/shared/{token_of(second)}").status_code == 404  # revoked
    assert world.get("/api/v1/shared/not-a-real-token").status_code == 404
    with psycopg.connect(settings.database_url_admin) as admin:
        assert admin.execute("select count(*) from notifications where kind = 'info' and campaign_id = %s", (campaign,)).fetchone()[0] == 0  # nothing opened, nothing announced


@needs_db
def test_the_list_marks_revoked_and_expired_links_as_not_active(world, model):
    gone = create(world).json()
    create(world)
    world.delete(f"{links(world)}/{gone['id']}")
    states = {row["id"]: row["active"] for row in world.get(links(world)).json()}
    assert states[gone["id"]] is False and list(states.values()).count(True) == 1


@needs_db
def test_the_lifetime_is_limited(world, model):
    assert create(world, days=0).status_code == 422
    assert create(world, days=91).status_code == 422
    assert create(world, days=7).status_code == 201


@needs_db
def test_there_is_a_cap_on_active_links(world, model, monkeypatch):
    from app.api import shares
    monkeypatch.setattr(shares, "MAX_ACTIVE", 2)
    assert [create(world).status_code for _ in range(3)] == [201, 201, 409]


@needs_db
def test_someone_elses_campaign_cannot_be_shared_listed_or_revoked(world, model):
    mine = create(world).json()["id"]
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    assert create(world).status_code == 404
    assert world.get(links(world)).status_code == 404
    assert world.delete(f"{links(world)}/{mine}").status_code == 404


# ---- the Studio dashboard

THEMES = {"type": "bar", "x": "theme", "y": "insights", "split_by": None, "filters": [], "limit": 12, "title": None, "since": None, "until": None, "resources": []}
DASHBOARD = {
    "v": 1, "page": {"filters": [], "since": None, "until": None},
    "tiles": [
        {"id": "themes", "kind": "chart", "title": "Themes", "prompt": "which themes", "spec": THEMES, "layout": {"x": 0, "y": 0, "w": 6, "h": 6}},
        {"id": "matrix", "kind": "matrix", "layout": {"x": 6, "y": 0, "w": 6, "h": 6}},
        {"id": "fc", "kind": "forecast", "forecast": {"narrative": False}, "layout": {"x": 0, "y": 6, "w": 12, "h": 6}},
    ],
}


def share_dashboard(world, specs=None, doc=None, **extra):
    return world.post(links(world), json={"kind": "dashboard", "doc": DASHBOARD if doc is None else doc, "specs": {"themes": THEMES} if specs is None else specs, **extra})


def open_link(world, created):
    app.dependency_overrides.pop(current_user, None)  # a visitor is not signed in
    return world.get(f"/api/v1/shared/{token_of(created)}")


@needs_db
def test_a_dashboard_link_freezes_the_charts_run_on_the_server(world, model):
    made = share_dashboard(world)
    assert made.status_code == 201 and made.json()["kind"] == "dashboard"
    w = world.world
    with psycopg.connect(settings.database_url_admin) as admin:  # the live data moves on after the link was made
        admin.execute("insert into insights (campaign_id, theme_id, summary_text, severity) values (%s, %s, 'later', 3)", (w.campaign, w.t_export))
    body = open_link(world, made).json()
    assert body["kind"] == "dashboard" and body["report"] is None
    shown = body["dashboard"]
    assert shown["campaign"] == "C" and shown["left_out"] == 1  # the forecast is not shared
    chart, matrix = shown["tiles"]
    assert (chart["id"], chart["title"], chart["prompt"], chart["layout"]) == ("themes", "Themes", "which themes", {"x": 0, "y": 0, "w": 6, "h": 6})
    assert dict(zip(chart["result"]["x"], chart["result"]["series"][0]["values"])) == {"Slow export": 3, "Onboarding gaps": 1}  # not 4 for export
    assert matrix["kind"] == "matrix" and {p["label"] for p in matrix["matrix"]["points"]} == {"Slow export", "Onboarding gaps"}


@needs_db
def test_the_chart_runs_with_the_spec_the_person_was_looking_at(world, model):
    narrowed = {**THEMES, "filters": [{"field": "segment", "values": ["Enterprise"]}]}
    body = open_link(world, share_dashboard(world, specs={"themes": narrowed})).json()
    chart = body["dashboard"]["tiles"][0]
    assert chart["spec"]["filters"] == [{"field": "segment", "values": ["enterprise"]}]  # values are matched in lower case
    assert dict(zip(chart["result"]["x"], chart["result"]["series"][0]["values"])) == {"Slow export": 2}  # only the Enterprise insights


@needs_db
def test_a_chart_with_no_matching_data_is_shared_as_empty(world, model):
    chart = open_link(world, share_dashboard(world, specs={"themes": None})).json()["dashboard"]["tiles"][0]
    assert chart["spec"] is None and chart["result"] is None


@needs_db
def test_a_chart_without_a_given_spec_uses_its_own(world, model):
    chart = open_link(world, share_dashboard(world, specs={})).json()["dashboard"]["tiles"][0]
    assert chart["result"]["x"]


@needs_db
def test_a_dashboard_link_needs_a_good_dashboard(world, model):
    assert world.post(links(world), json={"kind": "dashboard"}).status_code == 422
    broken = {"v": 1, "page": {}, "tiles": [{"id": "x", "kind": "nonsense", "layout": {}}]}
    assert share_dashboard(world, doc=broken).status_code == 422
    assert world.get(links(world)).json() == []  # nothing was made


@needs_db
def test_the_list_can_be_narrowed_to_one_kind(world, model):
    create(world)
    share_dashboard(world)
    everything = world.get(links(world)).json()
    assert sorted(row["kind"] for row in everything) == ["dashboard", "report"]
    only = world.get(links(world), params={"kind": "dashboard"}).json()
    assert [row["kind"] for row in only] == ["dashboard"]


@needs_db
def test_opening_a_dashboard_link_says_a_dashboard_was_opened(world, model):
    w = world.world
    open_link(world, share_dashboard(world))
    with psycopg.connect(settings.database_url_admin) as admin:
        rows = admin.execute("select title, link from notifications where campaign_id = %s and kind = 'info'", (w.campaign,)).fetchall()
    assert rows == [("Your shared dashboard was opened", "/roadmap/insights")]


@needs_db
def test_a_report_link_is_still_a_report(world, model):
    body = open_link(world, create(world)).json()
    assert body["kind"] == "report" and body["dashboard"] is None and body["report"]["campaign"] == "C"
