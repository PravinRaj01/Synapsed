"""A person's own Studio arrangement, on a real Neon database. Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set."""

import copy
from uuid import uuid4

import pytest

from app.core.auth import AuthUser, current_user
from app.main import app

from tests.test_canvases_api import BOARD, member, pytestmark, world  # noqa: F401


def url(world, campaign=None):
    return f"/api/v1/campaigns/{campaign or world.world.campaign}/my-dashboard"


def act_as(user):
    app.dependency_overrides[current_user] = lambda: AuthUser(id=user)


def test_nothing_is_saved_until_someone_saves(world):
    assert world.get(url(world)).json() == {"doc": None, "updated_at": None}


def test_a_viewer_saves_their_own_arrangement_and_gets_it_back(world):
    viewer = uuid4()
    member(world.world.workspace, viewer, "viewer")
    act_as(viewer)
    mine = copy.deepcopy(BOARD)
    mine["tiles"][0]["layout"] = {"x": 2, "y": 3, "w": 6, "h": 5}
    saved = world.put(url(world), json={"doc": mine})
    assert saved.status_code == 200, saved.text
    assert saved.json()["doc"]["tiles"][0]["layout"] == {"x": 2, "y": 3, "w": 6, "h": 5}
    assert saved.json()["updated_at"]
    assert world.get(url(world)).json()["doc"] == saved.json()["doc"]


def test_saving_again_replaces_it(world):
    first = copy.deepcopy(BOARD)
    second = copy.deepcopy(BOARD)
    second["tiles"][0]["layout"]["w"] = 4
    world.put(url(world), json={"doc": first})
    world.put(url(world), json={"doc": second})
    assert world.get(url(world)).json()["doc"]["tiles"][0]["layout"]["w"] == 4


def test_it_is_private_to_the_person_and_apart_from_the_teams_dashboard(world):
    world.put(url(world), json={"doc": BOARD})
    other = uuid4()
    member(world.world.workspace, other, "pm")
    act_as(other)
    assert world.get(url(world)).json()["doc"] is None  # a teammate does not see it
    listed = world.get(f"/api/v1/campaigns/{world.world.campaign}/canvases", params={"kind": "dashboard"}).json()
    assert listed == []  # and it is not the team's saved dashboard


def test_it_is_kept_per_campaign(world):
    world.put(url(world), json={"doc": BOARD})
    assert world.get(url(world, world.world.other)).json()["doc"] is None


def test_a_broken_document_is_refused(world):
    bad = world.put(url(world), json={"doc": {"v": 1, "page": {}, "tiles": [{"id": "x", "kind": "nonsense", "layout": {}}]}})
    assert bad.status_code == 422
    assert world.get(url(world)).json()["doc"] is None


def test_resetting_goes_back_to_the_teams_dashboard(world):
    world.put(url(world), json={"doc": BOARD})
    assert world.delete(url(world)).status_code == 204
    assert world.get(url(world)).json()["doc"] is None
    assert world.delete(url(world)).status_code == 204  # nothing saved is not an error


def test_someone_outside_the_workspace_gets_nothing(world):
    act_as(uuid4())
    assert world.get(url(world)).status_code == 404
    assert world.put(url(world), json={"doc": BOARD}).status_code == 404
    assert world.delete(url(world)).status_code == 404
