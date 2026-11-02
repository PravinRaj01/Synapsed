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


# One arrangement per dashboard

def mine(canvas_id):
    return f"/api/v1/canvases/{canvas_id}/my-layout"


def test_each_dashboard_has_its_own_arrangement(world):
    from tests.test_canvases_api import make

    first = make(world, kind="dashboard", name="Main").json()
    second = make(world, kind="dashboard", name="Second").json()
    wide = copy.deepcopy(BOARD)
    wide["tiles"][0]["layout"]["w"] = 4
    assert world.put(mine(first["id"]), json={"doc": wide}).status_code == 200
    assert world.get(mine(first["id"])).json()["doc"]["tiles"][0]["layout"]["w"] == 4
    assert world.get(mine(second["id"])).json() == {"doc": None, "updated_at": None}
    assert world.delete(mine(first["id"])).status_code == 204
    assert world.get(mine(first["id"])).json()["doc"] is None


def test_the_older_per_campaign_route_follows_the_main_dashboard(world):
    from tests.test_canvases_api import make

    main = make(world, kind="dashboard", name="Main").json()
    other = make(world, kind="dashboard", name="Second").json()
    world.put(url(world), json={"doc": BOARD})
    assert world.get(mine(main["id"])).json()["doc"] is not None
    assert world.get(mine(other["id"])).json()["doc"] is None
    world.delete(url(world))
    assert world.get(mine(main["id"])).json()["doc"] is None


def test_a_workflow_has_no_arrangement_and_a_stranger_cannot_reach_a_dashboard(world):
    from tests.test_canvases_api import make

    flow = make(world, name="Main").json()
    board = make(world, kind="dashboard", name="Main").json()
    assert world.get(mine(flow["id"])).status_code == 404
    act_as(uuid4())
    assert world.get(mine(board["id"])).status_code == 404
    assert world.put(mine(board["id"]), json={"doc": BOARD}).status_code == 404


def test_deleting_a_dashboard_takes_the_arrangements_with_it(world):
    import psycopg

    from app.core.config import get_settings
    from tests.test_canvases_api import make

    board = make(world, kind="dashboard", name="Main").json()
    world.put(mine(board["id"]), json={"doc": BOARD})
    assert world.delete(f"/api/v1/canvases/{board['id']}").status_code == 204
    with psycopg.connect(get_settings().database_url_admin) as admin:
        assert admin.execute("select count(*) from dashboard_prefs where canvas_id = %s", (board["id"],)).fetchone()[0] == 0
