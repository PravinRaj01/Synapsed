"""Who may do what, checked on the server. Against a real Neon database; skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set.

Contributors (owner, PM, researcher) add and judge evidence: sources, analysis, personas, PRDs. Managers (owner, PM) change what the team
shares: roadmap cards, new campaigns, the demo, pushes to Jira and Notion. A viewer only reads.
"""

from uuid import uuid4

import psycopg
import pytest

from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.main import app

from tests.test_canvases_api import member, pytestmark, world  # noqa: F401

settings = get_settings()
ROLES = ("owner", "pm", "researcher", "viewer")
CONTRIBUTORS = ("owner", "pm", "researcher")
MANAGERS = ("owner", "pm")


def seed(campaign):
    """A staged source, a roadmap card with a theme, a persona and a PRD, put in with the owner's database role."""
    with psycopg.connect(settings.database_url_admin) as admin:
        one = lambda sql, *p: admin.execute(sql, p).fetchone()[0]  # noqa: E731
        source = one("insert into resources (campaign_id, title, source_type, content, content_hash, status) values (%s, 't', 'transcript', 'Some text about a bin.', %s, 'staged') returning id::text", campaign, uuid4().hex)
        theme = one("insert into themes (campaign_id, label, color_code) values (%s, 'Theme', '#10b981') returning id::text", campaign)
        card = one("insert into roadmap_items (campaign_id, theme_id, title, description, horizon, impact_score, confidence_score, ease_score) values (%s, %s, 'Card', 'd', 'now', 5, 5, 5) returning id::text", campaign, theme)
        persona = one("insert into personas (campaign_id, name, description) values (%s, 'P', 'd') returning id::text", campaign)
        prd = one("insert into prds (roadmap_item_id, content, markdown) values (%s, '{\"prd\": {\"title\": \"x\"}}'::jsonb, 'md') returning id::text", card)
    return {"campaign": campaign, "source": source, "card": card, "persona": persona, "prd": prd}


def act_as(world, role):
    """Sign in as a new user with `role` in the workspace (the owner for "owner")."""
    user = world.world.owner if role == "owner" else uuid4()
    if role != "owner":
        member(world.world.workspace, user, role)
    app.dependency_overrides[current_user] = lambda: AuthUser(id=user)
    return user


# (name, lowest roles allowed, method, path, request options). `{x}` is filled from seed().
ROUTES = [
    ("approve a source", CONTRIBUTORS, "POST", "/api/v1/resources/{source}/approve", {}),
    ("reject a source", CONTRIBUTORS, "POST", "/api/v1/resources/{source}/reject", {}),
    ("restore a source", CONTRIBUTORS, "POST", "/api/v1/resources/{source}/restore", {}),
    ("delete a source", CONTRIBUTORS, "DELETE", "/api/v1/resources/{source}", {}),
    ("rename a source", CONTRIBUTORS, "PATCH", "/api/v1/resources/{source}", {"json": {"title": "Renamed"}}),
    ("set sources' segment", CONTRIBUTORS, "POST", "/api/v1/campaigns/{campaign}/resources/segment", {"json": {"resource_ids": ["{source}"], "segment_id": None}}),
    ("upload a file", CONTRIBUTORS, "POST", "/api/v1/ingest", {"data": {"campaign_id": "{campaign}", "source_type": "transcript"}, "files": {"file": ("a.txt", b"A note about a bin that smells.", "text/plain")}}),
    ("ask for an upload ticket", CONTRIBUTORS, "POST", "/api/v1/uploads", {"json": {"campaign_id": "{campaign}", "filename": "a.txt", "size": 10}}),
    ("research the web", CONTRIBUTORS, "POST", "/api/v1/research", {"json": {"campaign_id": "{campaign}", "query": "compost bin complaints"}}),
    ("run the analysis", CONTRIBUTORS, "POST", "/api/v1/analyze", {"json": {"campaign_id": "{campaign}"}}),
    ("add a persona", CONTRIBUTORS, "POST", "/api/v1/campaigns/{campaign}/personas", {"json": {"name": "Pat", "description": "Runs a stall."}}),
    ("write personas", CONTRIBUTORS, "POST", "/api/v1/campaigns/{campaign}/personas/generate", {"json": {}}),
    ("change a persona", CONTRIBUTORS, "PATCH", "/api/v1/personas/{persona}", {"json": {"name": "Pat"}}),
    ("delete a persona", CONTRIBUTORS, "DELETE", "/api/v1/personas/{persona}", {}),
    ("draft a PRD", CONTRIBUTORS, "POST", "/api/v1/roadmap/{card}/prd", {}),
    ("delete a PRD", CONTRIBUTORS, "DELETE", "/api/v1/prds/{prd}", {}),
    ("move a roadmap card", MANAGERS, "PATCH", "/api/v1/roadmap/{card}", {"json": {"horizon": "next"}}),
    ("send a PRD to Jira", MANAGERS, "POST", "/api/v1/prds/{prd}/jira", {}),
    ("send a PRD to Notion", MANAGERS, "POST", "/api/v1/prds/{prd}/notion", {}),
    ("send the report to Notion", MANAGERS, "POST", "/api/v1/campaigns/{campaign}/executive-report/notion", {}),
    ("load the demo", MANAGERS, "POST", "/api/v1/campaigns/{campaign}/demo", {}),
]
# Only the ones that change a row cheaply, with no model or network call, are run for the roles that are allowed.
SAFE = {"reject a source", "delete a source", "rename a source", "set sources' segment", "add a persona", "change a persona", "delete a persona", "delete a PRD", "move a roadmap card"}


def fill(value, ids):
    if isinstance(value, str):
        return value.format(**ids) if "{" in value else value
    if isinstance(value, dict):
        return {k: fill(v, ids) for k, v in value.items()}
    if isinstance(value, list):
        return [fill(v, ids) for v in value]
    return value


def call(world, route, ids):
    _, _, method, path, options = route
    return world.request(method, fill(path, ids), **fill(options, ids))


DENIED = [(r[0], role) for r in ROUTES for role in ROLES if role not in r[1]]
ALLOWED = [(r[0], role) for r in ROUTES if r[0] in SAFE for role in r[1]]


@pytest.mark.parametrize("name, role", DENIED)
def test_a_role_without_the_right_is_refused_and_nothing_changes(world, name, role):
    route = next(r for r in ROUTES if r[0] == name)
    ids = seed(world.world.campaign)
    act_as(world, role)
    r = call(world, route, ids)
    assert r.status_code == 403, f"{role} should not be able to {name}: {r.status_code} {r.text[:150]}"
    assert str(r.json()["detail"]).startswith("Only an owner")
    with psycopg.connect(settings.database_url_admin) as admin:  # still as it was
        assert admin.execute("select count(*) from resources where id = %s and status = 'staged'", (ids["source"],)).fetchone()[0] == 1
        assert admin.execute("select horizon from roadmap_items where id = %s", (ids["card"],)).fetchone()[0] == "now"
        assert admin.execute("select count(*) from personas where id = %s", (ids["persona"],)).fetchone()[0] == 1
        assert admin.execute("select count(*) from prds where id = %s", (ids["prd"],)).fetchone()[0] == 1


@pytest.mark.parametrize("name, role", ALLOWED)
def test_a_role_with_the_right_gets_through(world, name, role):
    route = next(r for r in ROUTES if r[0] == name)
    ids = seed(world.world.campaign)
    act_as(world, role)
    r = call(world, route, ids)
    assert r.status_code in (200, 201, 204), f"{role} should be able to {name}: {r.status_code} {r.text[:150]}"


def test_creating_a_campaign_needs_an_owner_or_pm(world):
    body = {"workspace_id": str(world.world.workspace), "name": "Another", "segments": []}
    for role in ROLES:
        act_as(world, role)
        r = world.post("/api/v1/campaigns", json=body)
        assert r.status_code == (201 if role in MANAGERS else 403), f"{role}: {r.status_code} {r.text[:120]}"
        if r.status_code == 201:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from campaigns where id = %s", (r.json()["id"],))


def test_someone_outside_the_workspace_gets_a_404_not_a_403(world):
    ids = seed(world.world.campaign)
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    for route in ROUTES:
        r = call(world, route, ids)
        assert r.status_code == 404, f"{route[0]}: {r.status_code} {r.text[:120]}"


def test_a_viewer_can_still_read_and_ask(world):
    act_as(world, "viewer")
    campaign = world.world.campaign
    assert world.get(f"/api/v1/campaigns/{campaign}/personas").status_code == 200
    assert world.get(f"/api/v1/campaigns/{campaign}/roadmap").status_code == 200
    assert world.get(f"/api/v1/resources?campaign_id={campaign}").status_code == 200
    assert world.get(f"/api/v1/campaigns/{campaign}/overview").status_code == 200
