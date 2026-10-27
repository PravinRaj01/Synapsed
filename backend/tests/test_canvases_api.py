"""Saved canvases against a real Neon database. Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set."""

import copy
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.core import database
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.main import app

settings = get_settings()
pytestmark = pytest.mark.skipif(
    not (settings.database_url and settings.database_url_admin),
    reason="DATABASE_URL and DATABASE_URL_ADMIN are not set",
)

FLOW = {"v": 1, "nodes": [{"id": "s", "type": "source", "position": {"x": 0, "y": 0}, "config": {"mode": "all"}},
                          {"id": "t", "type": "themes", "position": {"x": 300, "y": 0}, "config": {"limit": 5}}],
        "edges": [{"id": "e1", "source": "s", "target": "t"}]}
BOARD = {"v": 1, "page": {}, "tiles": [{"id": "m", "kind": "matrix", "layout": {"x": 0, "y": 0, "w": 12, "h": 8}}]}


def member(workspace, user, role):
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("insert into workspace_members (workspace_id, user_id, role) values (%s, %s, %s)", (workspace, user, role))


@pytest.fixture
def world():
    who = SimpleNamespace(id=uuid4())
    app.dependency_overrides[current_user] = lambda: AuthUser(id=who.id)
    with TestClient(app) as client:
        with database.user_tx(who.id) as conn:
            ws = conn.execute("select create_workspace('Canvas test', 'Acme', 'SaaS') as id").fetchone()["id"]
            camp = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'C') returning id", (ws,)).fetchone()["id"]
            other = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'D') returning id", (ws,)).fetchone()["id"]
        client.world = SimpleNamespace(who=who, owner=who.id, workspace=ws, campaign=str(camp), other=str(other))
        yield client
    app.dependency_overrides.clear()
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from workspaces where id = %s", (ws,))


def make(world, kind="workflow", name="Main", doc=None, campaign=None):
    return world.post(f"/api/v1/campaigns/{campaign or world.world.campaign}/canvases",
                      json={"kind": kind, "name": name, "doc": doc if doc is not None else (FLOW if kind == "workflow" else BOARD)})


def test_a_manager_saves_a_canvas_and_everyone_can_list_and_open_it(world):
    r = make(world, name="  Our   flow ")
    assert r.status_code == 201, r.text
    saved = r.json()
    assert (saved["kind"], saved["name"], saved["version"], saved["updated_by"]) == ("workflow", "Our flow", 1, str(world.world.owner))  # tidied name
    assert [n["id"] for n in saved["doc"]["nodes"]] == ["s", "t"] and saved["doc"]["nodes"][1]["config"]["measure"] == "impact"  # defaults filled in

    make(world, "dashboard", "Board")
    listed = world.get(f"/api/v1/campaigns/{world.world.campaign}/canvases").json()
    assert {c["name"] for c in listed} == {"Our flow", "Board"} and all("doc" not in c for c in listed)  # the list is light
    assert [c["name"] for c in world.get(f"/api/v1/campaigns/{world.world.campaign}/canvases", params={"kind": "dashboard"}).json()] == ["Board"]
    opened = world.get(f"/api/v1/canvases/{saved['id']}").json()
    assert opened["doc"] == saved["doc"] and opened["version"] == 1
    assert world.get(f"/api/v1/campaigns/{world.world.other}/canvases").json() == []  # per campaign


def test_names_are_unique_per_campaign_and_kind(world):
    assert make(world, name="Main").status_code == 201
    dup = make(world, name="main ")
    assert dup.status_code == 201  # names are exact: a different spelling is a different canvas
    clash = make(world, name="Main")
    assert clash.status_code == 409 and "already has a workflow called" in clash.json()["detail"]
    assert make(world, "dashboard", "Main").status_code == 201  # another kind
    assert make(world, name="Main", campaign=world.world.other).status_code == 201  # another campaign


def test_a_campaign_keeps_at_most_twenty_of_a_kind(world):
    for i in range(20):
        assert make(world, "dashboard", f"B{i}").status_code == 201
    over = make(world, "dashboard", "B20")
    assert over.status_code == 409 and "at most 20 dashboards" in over.json()["detail"]
    assert make(world, "workflow", "F0").status_code == 201  # the other kind has its own allowance


def test_saving_again_makes_a_new_version_and_the_edit_can_rename(world):
    first = make(world).json()
    edited = copy.deepcopy(FLOW)
    edited["nodes"][1]["config"]["limit"] = 9
    r = world.put(f"/api/v1/canvases/{first['id']}", json={"doc": edited, "version": 1, "name": "Renamed"})
    assert r.status_code == 200, r.text
    now = r.json()
    assert (now["version"], now["name"], now["doc"]["nodes"][1]["config"]["limit"]) == (2, "Renamed", 9)
    assert now["updated_at"] > first["updated_at"] and now["created_at"] == first["created_at"]
    kept = world.put(f"/api/v1/canvases/{first['id']}", json={"doc": edited, "version": 2}).json()
    assert (kept["version"], kept["name"]) == (3, "Renamed")  # no name given: it stays


def test_a_second_person_saving_from_an_old_version_is_told_instead_of_overwriting(world):
    pm = uuid4()
    member(world.world.workspace, pm, "pm")
    first = make(world).json()
    mine = copy.deepcopy(FLOW)
    mine["nodes"][1]["config"]["limit"] = 9
    assert world.put(f"/api/v1/canvases/{first['id']}", json={"doc": mine, "version": 1}).status_code == 200  # the owner saves: version 2

    world.world.who.id = pm  # the PM was still looking at version 1
    theirs = copy.deepcopy(FLOW)
    theirs["nodes"][1]["config"]["limit"] = 3
    r = world.put(f"/api/v1/canvases/{first['id']}", json={"doc": theirs, "version": 1})
    assert r.status_code == 409
    body = r.json()
    assert body["current_version"] == 2 and body["updated_by"] == str(world.world.owner) and "Someone else saved" in body["detail"] and body["updated_at"]
    assert world.get(f"/api/v1/canvases/{first['id']}").json()["doc"]["nodes"][1]["config"]["limit"] == 9  # nothing was overwritten
    again = world.put(f"/api/v1/canvases/{first['id']}", json={"doc": theirs, "version": body["current_version"]})  # after loading the latest
    assert again.status_code == 200 and again.json()["version"] == 3 and again.json()["updated_by"] == str(pm)


def test_renaming_onto_another_canvas_of_the_same_kind_is_refused(world):
    make(world, name="One")
    two = make(world, name="Two").json()
    r = world.put(f"/api/v1/canvases/{two['id']}", json={"doc": FLOW, "version": 1, "name": "One"})
    assert r.status_code == 409 and "already has a workflow called" in r.json()["detail"]
    assert world.get(f"/api/v1/canvases/{two['id']}").json()["version"] == 1


@pytest.mark.parametrize("doc,message", [
    ({"nodes": [{"id": "a", "type": "shell", "position": {"x": 0, "y": 0}}]}, "nodes"),
    ({"nodes": [{"id": "a", "type": "themes", "position": {"x": 0, "y": 0}, "config": {}}, {"id": "b", "type": "themes", "position": {"x": 0, "y": 0}, "config": {}}],
      "edges": [{"id": "e1", "source": "a", "target": "b"}, {"id": "e2", "source": "b", "target": "a"}]}, "loop"),
])
def test_a_document_that_cannot_run_is_refused_and_nothing_changes(world, doc, message):
    assert make(world, doc=doc).status_code == 422
    first = make(world).json()
    r = world.put(f"/api/v1/canvases/{first['id']}", json={"doc": doc, "version": 1})
    assert r.status_code == 422 and message in r.json()["detail"]
    assert world.get(f"/api/v1/canvases/{first['id']}").json()["version"] == 1


def test_a_document_of_the_wrong_shape_for_its_kind_is_refused(world):
    assert make(world, "dashboard", "Wrong", doc=FLOW).status_code == 422  # a workflow saved as a dashboard
    assert make(world, "workflow", "Wrong", doc=BOARD).status_code == 422
    assert make(world, "chart", "x").status_code == 422  # not a kind


def test_bad_names_and_bodies_are_refused(world):
    for body in ({"kind": "workflow", "name": "", "doc": FLOW}, {"kind": "workflow", "name": "   ", "doc": FLOW}, {"kind": "workflow", "name": "x" * 81, "doc": FLOW},
                 {"kind": "workflow", "name": "ok"}, {"kind": "workflow", "doc": FLOW}):
        assert world.post(f"/api/v1/campaigns/{world.world.campaign}/canvases", json=body).status_code == 422


def test_a_canvas_can_be_deleted_and_is_then_gone(world):
    saved = make(world).json()
    assert world.delete(f"/api/v1/canvases/{saved['id']}").status_code == 204
    assert world.get(f"/api/v1/canvases/{saved['id']}").status_code == 404
    assert world.delete(f"/api/v1/canvases/{saved['id']}").status_code == 404
    assert world.get(f"/api/v1/campaigns/{world.world.campaign}/canvases").json() == []


@pytest.mark.parametrize("role", ["researcher", "viewer"])
def test_researchers_and_viewers_can_read_but_not_write(world, role):
    saved = make(world).json()
    other = uuid4()
    member(world.world.workspace, other, role)
    world.world.who.id = other
    assert world.get(f"/api/v1/canvases/{saved['id']}").status_code == 200
    assert [c["id"] for c in world.get(f"/api/v1/campaigns/{world.world.campaign}/canvases").json()] == [saved["id"]]
    create = make(world, name="Mine")
    assert create.status_code == 403 and "Only an owner or PM" in create.json()["detail"]
    assert world.put(f"/api/v1/canvases/{saved['id']}", json={"doc": FLOW, "version": 1}).status_code == 403
    assert world.delete(f"/api/v1/canvases/{saved['id']}").status_code == 403
    world.world.who.id = world.world.owner
    assert world.get(f"/api/v1/canvases/{saved['id']}").json()["version"] == 1  # untouched


def test_a_pm_can_write(world):
    pm = uuid4()
    member(world.world.workspace, pm, "pm")
    world.world.who.id = pm
    saved = make(world, name="PM flow")
    assert saved.status_code == 201 and saved.json()["updated_by"] == str(pm)
    assert world.delete(f"/api/v1/canvases/{saved.json()['id']}").status_code == 204


def test_someone_outside_the_workspace_sees_and_changes_nothing(world):
    saved = make(world).json()
    world.world.who.id = uuid4()
    c = world.world.campaign
    assert world.get(f"/api/v1/canvases/{saved['id']}").status_code == 404
    assert world.get(f"/api/v1/campaigns/{c}/canvases").status_code == 404
    assert make(world, name="Sneaky").status_code == 404
    assert world.put(f"/api/v1/canvases/{saved['id']}", json={"doc": FLOW, "version": 1}).status_code == 404
    assert world.delete(f"/api/v1/canvases/{saved['id']}").status_code == 404
    world.world.who.id = world.world.owner
    assert world.get(f"/api/v1/canvases/{saved['id']}").json()["version"] == 1


def test_the_database_itself_hides_canvases_from_non_members_and_refuses_their_inserts(world):
    saved = make(world).json()
    stranger = uuid4()
    with database.user_tx(stranger) as conn:
        assert conn.execute("select count(*) as n from canvases where id = %s", (saved["id"],)).fetchone()["n"] == 0
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with database.user_tx(stranger) as conn:
            conn.execute("insert into canvases (campaign_id, kind, name, doc) values (%s, 'workflow', 'x', '{}')", (world.world.campaign,))


def test_an_unknown_campaign_or_canvas_is_a_404(world):
    assert make(world, campaign=str(uuid4())).status_code == 404
    assert world.get(f"/api/v1/campaigns/{uuid4()}/canvases").status_code == 404
    assert world.get(f"/api/v1/canvases/{uuid4()}").status_code == 404
    assert world.get("/api/v1/canvases/not-a-uuid").status_code == 422


def test_deleting_a_campaign_takes_its_canvases_with_it(world):
    make(world)
    make(world, "dashboard", "B")
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from campaigns where id = %s", (world.world.campaign,))
        assert admin.execute("select count(*) from canvases where campaign_id = %s", (world.world.campaign,)).fetchone()[0] == 0
