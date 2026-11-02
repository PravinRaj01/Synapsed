"""Export and import of canvases against a real Neon database. Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set."""

import copy
from uuid import uuid4

import psycopg

from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.main import app

from tests.test_canvases_api import BOARD, make, member, pytestmark, world  # noqa: F401

settings = get_settings()


def seed(campaign, theme=None, segments=(), sources=()):
    """Insert a theme, segments and sources into a campaign (as the owner, past RLS); returns their ids by label."""
    ids = {}
    with psycopg.connect(settings.database_url_admin) as admin:
        if theme:
            ids[theme] = admin.execute("insert into themes (campaign_id, label, color_code) values (%s, %s, '#10b981') returning id::text", (campaign, theme)).fetchone()[0]
        for name in segments:
            ids[name] = admin.execute("insert into segments (campaign_id, name, tier) values (%s, %s, 'other') returning id::text", (campaign, name)).fetchone()[0]
        for title in sources:
            ids[title] = admin.execute(
                "insert into resources (campaign_id, title, source_type, content, content_hash, status) values (%s, %s, 'transcript', %s, %s, 'approved') returning id::text",
                (campaign, title, title, uuid4().hex)).fetchone()[0]
    return ids


def flow(ids):
    return {"v": 1, "nodes": [
        {"id": "src", "type": "source", "position": {"x": 0, "y": 0}, "config": {"mode": "pick", "resource_ids": [ids["Interview A"]]}},
        {"id": "flt", "type": "filter", "position": {"x": 300, "y": 0}, "config": {"segment_ids": [ids["Free"]], "theme_ids": [ids["Bank matching"]]}},
    ], "edges": [{"id": "e1", "source": "src", "target": "flt"}]}


def exported(world, canvas_id):
    r = world.get(f"/api/v1/canvases/{canvas_id}/export")
    assert r.status_code == 200, r.text
    return r.json()


def importing(world, campaign, file, **extra):
    return world.post(f"/api/v1/campaigns/{campaign}/canvases/import", json={"file": file, **extra})


def test_a_workflow_exports_with_a_label_for_every_id(world):
    here = seed(world.world.campaign, "Bank matching", ["Free"], ["Interview A"])
    canvas = make(world, name="Flow", doc=flow(here)).json()
    file = exported(world, canvas["id"])
    assert (file["format"], file["format_version"], file["name"], file["app"]) == ("synapsed.workflow", 1, "Flow", "Synapsed")
    assert file["doc"] == canvas["doc"]
    assert file["refs"] == {"themes": {here["Bank matching"]: "Bank matching"}, "segments": {here["Free"]: "Free"}, "resources": {here["Interview A"]: "Interview A"}}


def test_it_imports_into_another_campaign_by_label_and_says_what_it_left_out(world):
    here = seed(world.world.campaign, "Bank matching", ["Free"], ["Interview A"])
    there = seed(world.world.other, "bank  MATCHING", ["Enterprise"])  # the theme is there, the segment and the source are not
    file = exported(world, make(world, name="Flow", doc=flow(here)).json()["id"])
    r = importing(world, world.world.other, file, file_name="flow.synfl")
    assert r.status_code == 201, r.text
    out = r.json()
    assert (out["matched"], out["total"]) == (1, 3)
    assert out["canvas"]["campaign_id"] == world.world.other and out["canvas"]["name"] == "Flow" and out["canvas"]["version"] == 1
    nodes = {n["id"]: n["config"] for n in out["canvas"]["doc"]["nodes"]}
    assert nodes["flt"]["theme_ids"] == [there["bank  MATCHING"]] and nodes["flt"]["segment_ids"] == []
    assert (nodes["src"]["mode"], nodes["src"]["resource_ids"]) == ("all", [])
    assert "Source node: 1 source not found in this campaign" in out["dropped"]
    assert "Filter node: 1 segment not found in this campaign" in out["dropped"]
    assert any("now reads all approved sources" in m for m in out["dropped"])
    versions = world.get(f"/api/v1/canvases/{out['canvas']['id']}/versions").json()
    assert [v["label"] for v in versions] == ["Imported from flow.synfl"]


def test_it_comes_back_unchanged_in_the_same_campaign_under_a_new_name(world):
    here = seed(world.world.campaign, "Bank matching", ["Free"], ["Interview A"])
    original = make(world, name="Flow", doc=flow(here)).json()
    out = importing(world, world.world.campaign, exported(world, original["id"])).json()
    assert out["canvas"]["name"] == "Flow (2)" and out["canvas"]["doc"] == original["doc"]
    assert (out["matched"], out["total"], out["dropped"]) == (3, 3, [])
    renamed = importing(world, world.world.campaign, exported(world, original["id"]), name="Mine").json()
    assert renamed["canvas"]["name"] == "Mine"


def test_a_dashboard_makes_the_same_trip(world):
    here = seed(world.world.campaign, sources=["Interview A"])
    board = copy.deepcopy(BOARD)
    board["tiles"].append({"id": "c", "kind": "chart", "title": "By theme", "spec": {"type": "bar", "x": "theme", "resources": [here["Interview A"]]},
                           "layout": {"x": 0, "y": 8, "w": 6, "h": 4}})
    file = exported(world, make(world, kind="dashboard", name="Board", doc=board).json()["id"])
    assert file["format"] == "synapsed.dashboard"
    out = importing(world, world.world.other, file).json()  # that campaign has no such source
    assert out["canvas"]["kind"] == "dashboard" and out["canvas"]["doc"]["tiles"][1]["spec"]["resources"] == []
    assert out["dropped"] == ["Tile “By theme”: 1 source not found in this campaign"]


def test_a_file_with_no_usable_name_is_called_imported(world):
    file = exported(world, make(world, kind="dashboard", name="Main").json()["id"])
    for name in ("", "   "):
        r = importing(world, world.world.campaign, {**file, "name": name})
        assert r.status_code == 201, r.text
    assert [c["name"] for c in world.get(f"/api/v1/campaigns/{world.world.campaign}/canvases").json() if c["name"].startswith("Imported")] == ["Imported (2)", "Imported"]


def test_a_file_that_is_not_ours_is_refused(world):
    r = importing(world, world.world.campaign, {"format": "other", "format_version": 1, "doc": {}})
    assert r.status_code == 422 and "not a Synapsed" in r.json()["detail"]
    bad = {"format": "synapsed.workflow", "format_version": 1, "doc": {"v": 1, "nodes": [{"id": "a", "type": "nope"}], "edges": []}}
    assert importing(world, world.world.campaign, bad).status_code == 422  # the document rules still apply


def test_only_an_owner_or_pm_can_import_and_everyone_can_export(world):
    canvas = make(world, kind="dashboard").json()
    file = exported(world, canvas["id"])
    viewer = uuid4()
    member(world.world.workspace, viewer, "viewer")
    app.dependency_overrides[current_user] = lambda: AuthUser(id=viewer)
    assert world.get(f"/api/v1/canvases/{canvas['id']}/export").status_code == 200
    assert importing(world, world.world.campaign, file).status_code == 403
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    assert world.get(f"/api/v1/canvases/{canvas['id']}/export").status_code == 404
    assert importing(world, world.world.campaign, file).status_code == 404


def test_an_import_counts_towards_the_twenty(world):
    file = exported(world, make(world, kind="dashboard", name="Main").json()["id"])
    for _ in range(19):
        assert importing(world, world.world.campaign, file).status_code == 201
    r = importing(world, world.world.campaign, file)
    assert r.status_code == 409 and "at most 20" in r.json()["detail"]
