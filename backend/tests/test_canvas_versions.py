"""Canvas versions and copies against a real Neon database. Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set."""

import copy
from uuid import uuid4

import psycopg
import pytest

from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.main import app

from tests.test_canvases_api import BOARD, make, member, pytestmark, world  # noqa: F401


def versions(world, canvas_id):
    return world.get(f"/api/v1/canvases/{canvas_id}/versions")


def keep(world, canvas_id, label=""):
    return world.post(f"/api/v1/canvases/{canvas_id}/versions", json={"label": label})


def edit(world, canvas, width, height=8):
    """Save the board with its tile `width` wide and `height` high; returns the new canvas row."""
    doc = copy.deepcopy(BOARD)
    doc["tiles"][0]["layout"].update(w=width, h=height)
    r = world.put(f"/api/v1/canvases/{canvas['id']}", json={"doc": doc, "version": canvas["version"]})
    assert r.status_code == 200, r.text
    return r.json()


def act_as(user):
    app.dependency_overrides[current_user] = lambda: AuthUser(id=user)


def test_a_version_is_kept_listed_and_opened(world):
    canvas = make(world, kind="dashboard").json()
    r = keep(world, canvas["id"], "  First   cut ")
    assert r.status_code == 201, r.text
    saved = r.json()
    assert saved["created"] is True
    assert (saved["version"]["number"], saved["version"]["label"], saved["version"]["items"]) == (1, "First cut", 1)  # one tile
    assert saved["version"]["created_by"] == str(world.world.owner)
    listed = versions(world, canvas["id"]).json()
    assert [v["number"] for v in listed] == [1] and "doc" not in listed[0]
    opened = world.get(f"/api/v1/canvases/{canvas['id']}/versions/1").json()
    assert opened["doc"]["tiles"][0]["id"] == "m"


def test_a_workflow_version_counts_nodes(world):
    canvas = make(world).json()
    assert keep(world, canvas["id"]).json()["version"]["items"] == 2


def test_keeping_the_same_document_again_adds_nothing(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"], "one")
    again = keep(world, canvas["id"], "two")
    assert again.status_code == 200 and again.json()["created"] is False
    assert again.json()["version"]["label"] == "one"  # the latest one is returned
    assert len(versions(world, canvas["id"]).json()) == 1


def test_only_the_latest_twenty_are_kept(world):
    canvas = make(world, kind="dashboard").json()
    for i in range(22):  # 22 different documents, each kept as a version
        canvas = edit(world, canvas, i % 12 + 1, i % 7 + 2)
        keep(world, canvas["id"], f"w{i}")
    listed = versions(world, canvas["id"]).json()
    assert len(listed) == 20 and listed[0]["number"] == 22 and listed[-1]["number"] == 3
    assert listed[0]["number"] > listed[-1]["number"] and listed[0]["label"].startswith("w")
    assert world.get(f"/api/v1/canvases/{canvas['id']}/versions/1").status_code == 404  # the oldest were trimmed


def test_restoring_goes_back_and_keeps_what_was_there(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"], "wide")
    canvas = edit(world, canvas, 5)  # the canvas now differs from version 1
    r = world.post(f"/api/v1/canvases/{canvas['id']}/versions/1/restore")
    assert r.status_code == 200, r.text
    restored = r.json()
    assert restored["doc"]["tiles"][0]["layout"]["w"] == 12 and restored["version"] == canvas["version"] + 1
    labels = [v["label"] for v in versions(world, canvas["id"]).json()]
    assert "Before restoring v1" in labels  # what was there is not lost
    assert world.post(f"/api/v1/canvases/{canvas['id']}/versions/99/restore").status_code == 404


def test_going_back_and_forth_between_versions_adds_no_copies_of_kept_states(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"], "wide")  # v1
    canvas = edit(world, canvas, 5)
    keep(world, canvas["id"], "narrow")  # v2
    for number in (1, 2, 1, 2):  # what is there each time is already v1 or v2
        assert world.post(f"/api/v1/canvases/{canvas['id']}/versions/{number}/restore").status_code == 200
    assert [v["label"] for v in versions(world, canvas["id"]).json()] == ["narrow", "wide"]
    canvas = edit(world, world.get(f"/api/v1/canvases/{canvas['id']}").json(), 3)  # something new
    world.post(f"/api/v1/canvases/{canvas['id']}/versions/1/restore")
    assert [v["label"] for v in versions(world, canvas["id"]).json()] == ["Before restoring v1", "narrow", "wide"]


def test_an_automatic_copy_is_skipped_when_any_kept_version_matches(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"], "wide")  # v1
    canvas = edit(world, canvas, 5)
    keep(world, canvas["id"], "narrow")  # v2
    canvas = edit(world, canvas, 12)  # the same as v1 again
    auto = world.post(f"/api/v1/canvases/{canvas['id']}/versions", json={"label": "Before starting again", "automatic": True})
    assert auto.status_code == 200 and auto.json()["created"] is False and auto.json()["version"]["number"] == 1
    by_hand = keep(world, canvas["id"], "on purpose")  # a version saved on purpose only skips a repeat of the latest
    assert by_hand.status_code == 201 and by_hand.json()["version"]["number"] == 3


def test_viewers_and_researchers_can_read_versions_but_not_change_anything(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"], "x")
    for role in ("viewer", "researcher"):
        other = uuid4()
        member(world.world.workspace, other, role)
        act_as(other)
        assert versions(world, canvas["id"]).status_code == 200
        assert world.get(f"/api/v1/canvases/{canvas['id']}/versions/1").status_code == 200
        assert keep(world, canvas["id"]).status_code == 403
        assert world.post(f"/api/v1/canvases/{canvas['id']}/versions/1/restore").status_code == 403
        assert world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={}).status_code == 403


def test_someone_outside_the_workspace_cannot_see_them(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"])
    act_as(uuid4())
    assert versions(world, canvas["id"]).status_code == 404
    assert world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={}).status_code == 404


def test_deleting_a_canvas_deletes_its_versions(world):
    canvas = make(world, kind="dashboard").json()
    keep(world, canvas["id"])
    assert world.delete(f"/api/v1/canvases/{canvas['id']}").status_code == 204
    with psycopg.connect(get_settings().database_url_admin) as admin:
        assert admin.execute("select count(*) from canvas_versions where canvas_id = %s", (canvas["id"],)).fetchone()[0] == 0


def test_a_copy_gets_its_own_name_and_starts_at_version_one(world):
    canvas = make(world, name="Main").json()
    r = world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={})
    assert r.status_code == 201, r.text
    first = r.json()
    assert (first["name"], first["kind"], first["version"], first["doc"]) == ("Main (copy)", "workflow", 1, canvas["doc"])
    assert first["id"] != canvas["id"]
    assert [v["label"] for v in versions(world, first["id"]).json()] == ["Copied from Main"]
    second = world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={}).json()
    assert second["name"] == "Main (copy) (2)"
    named = world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={"name": "Experiment"}).json()
    assert named["name"] == "Experiment"
    clash = world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={"name": "Experiment"}).json()
    assert clash["name"] == "Experiment (2)"


def test_a_campaign_cannot_copy_past_twenty(world):
    canvas = make(world, name="Main").json()
    for i in range(19):
        assert world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={"name": f"Copy {i}"}).status_code == 201
    r = world.post(f"/api/v1/canvases/{canvas['id']}/duplicate", json={})
    assert r.status_code == 409 and "at most 20" in r.json()["detail"]
