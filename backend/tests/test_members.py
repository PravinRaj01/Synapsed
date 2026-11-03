"""Members, invites and roles against a real Neon database. Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set.

The email is never really sent: the mailer is replaced, so nothing bounces into anyone's inbox.
"""

import hashlib
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest

from app.api import members as members_api
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.main import app
from app.mailer import MailNotConfigured

from tests.test_canvases_api import member, pytestmark, world  # noqa: F401

settings = get_settings()


@pytest.fixture
def team(world, monkeypatch):  # noqa: F811
    """The world's workspace with real sign-in rows for its people, and a mailer that records instead of sending."""
    made, sent = [], []

    def person(name, verified=True, user_id=None):
        uid = user_id or uuid4()
        email = f"{name.lower()}-{uuid4().hex[:6]}@example.com"
        with psycopg.connect(settings.database_url_admin) as admin:
            admin.execute('insert into neon_auth."user" (id, name, email, "emailVerified", "updatedAt") values (%s, %s, %s, %s, now())', (uid, name, email, verified))
        made.append(uid)
        return SimpleNamespace(id=uid, email=email, name=name)

    def fake_send(_settings, to, subject, html, text):
        sent.append({"to": to, "subject": subject, "text": text})

    monkeypatch.setattr(members_api, "send_mail", fake_send)
    owner = person("Olivia", user_id=world.world.owner)
    ws = str(world.world.workspace)

    def act_as(who):
        app.dependency_overrides[current_user] = lambda: AuthUser(id=getattr(who, "id", who))

    def join(role, name=None):
        who = person(name or role.title())
        member(world.world.workspace, who.id, role)
        return who

    yield SimpleNamespace(client=world, ws=ws, owner=owner, person=person, act_as=act_as, join=join, sent=sent, base=f"/api/v1/workspaces/{ws}")
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute('delete from neon_auth."user" where id = any(%s)', (made,))


def invite(team, email, role="researcher"):
    return team.client.post(f"{team.base}/invites", json={"email": email, "role": role})


def token_of(response):
    return response.json()["link"].rsplit("/", 1)[-1]


def roles(team):
    return {m["name"]: m["role"] for m in team.client.get(f"{team.base}/members").json()}


# ---------------------------------------------------------------- the list

def test_every_member_sees_who_is_in_the_workspace_owner_first_and_a_stranger_sees_nothing(team):
    team.join("viewer", "Vera")
    team.join("pm", "Paul")
    team.act_as(team.join("researcher", "Rita"))
    listed = team.client.get(f"{team.base}/members").json()
    assert [m["role"] for m in listed] == ["owner", "pm", "researcher", "viewer"]
    assert [m["name"] for m in listed][:2] == ["Olivia", "Paul"]
    assert [m["is_you"] for m in listed] == [False, False, True, False]
    assert all(m["email"].endswith("@example.com") for m in listed)
    team.act_as(uuid4())
    assert team.client.get(f"{team.base}/members").status_code == 404


# ---------------------------------------------------------------- inviting

@pytest.mark.parametrize("role", ["researcher", "viewer"])
def test_only_an_owner_or_pm_can_invite_or_see_invites(team, role):
    team.act_as(team.join(role))
    assert invite(team, "new@example.com").status_code == 403
    assert team.client.get(f"{team.base}/invites").status_code == 403


def test_an_invite_is_emailed_with_a_link_and_is_listed_until_it_is_used(team):
    r = invite(team, "  Newcomer@Example.com ", "viewer")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["emailed"] is True and body["invite"]["email"] == "newcomer@example.com" and body["invite"]["role"] == "viewer"
    assert body["link"].startswith(settings.public_web_url.rstrip("/") + "/invite/")
    assert len(team.sent) == 1 and team.sent[0]["to"] == "newcomer@example.com"
    assert body["link"] in team.sent[0]["text"] and "Olivia invited you" in team.sent[0]["text"]
    assert [i["email"] for i in team.client.get(f"{team.base}/invites").json()] == ["newcomer@example.com"]


def test_only_a_hash_of_the_link_is_kept(team):
    token = token_of(invite(team, "someone@example.com"))
    with psycopg.connect(settings.database_url_admin) as admin:
        stored = admin.execute("select token_hash from workspace_invites where workspace_id = %s", (team.ws,)).fetchone()[0]
    assert stored == hashlib.sha256(token.encode()).hexdigest() and token not in stored


def test_if_the_email_cannot_be_sent_the_invite_still_exists_and_the_link_comes_back(team, monkeypatch):
    def down(*args):
        raise MailNotConfigured("no SMTP login")

    monkeypatch.setattr(members_api, "send_mail", down)
    r = invite(team, "offline@example.com")
    assert r.status_code == 201 and r.json()["emailed"] is False and r.json()["link"]
    assert len(team.client.get(f"{team.base}/invites").json()) == 1


def test_a_bad_address_or_an_owner_invite_is_refused(team):
    assert invite(team, "not-an-address").status_code == 422
    assert invite(team, "x@example.com", "owner").status_code == 422


def test_inviting_someone_who_is_already_in_is_refused(team):
    existing = team.join("viewer", "Vera")
    r = invite(team, existing.email.upper())
    assert r.status_code == 409 and "already a member" in r.json()["detail"]


def test_inviting_again_replaces_the_first_invite(team):
    first = token_of(invite(team, "again@example.com", "viewer"))
    second = token_of(invite(team, "again@example.com", "pm"))
    assert first != second
    assert team.client.get("/api/v1/invites/preview", params={"token": first}).json()["state"] == "revoked"
    assert team.client.get("/api/v1/invites/preview", params={"token": second}).json()["role"] == "pm"
    assert len(team.client.get(f"{team.base}/invites").json()) == 1


def test_an_invite_can_be_withdrawn_and_its_link_stops_working(team):
    r = invite(team, "gone@example.com")
    token = token_of(r)
    assert team.client.delete(f"/api/v1/invites/{r.json()['invite']['id']}").status_code == 204
    assert team.client.get(f"{team.base}/invites").json() == []
    assert team.client.get("/api/v1/invites/preview", params={"token": token}).json()["state"] == "revoked"
    team.act_as(team.person("Gone", True))
    assert team.client.post("/api/v1/invites/accept", json={"token": token}).status_code == 410
    assert team.client.delete(f"/api/v1/invites/{r.json()['invite']['id']}").status_code == 404  # already withdrawn


def test_a_researcher_cannot_withdraw_an_invite(team):
    r = invite(team, "keep@example.com")
    team.act_as(team.join("researcher"))
    assert team.client.delete(f"/api/v1/invites/{r.json()['invite']['id']}").status_code == 404  # they cannot even see it


# ---------------------------------------------------------------- joining

def test_the_link_says_what_it_is_for_before_anyone_signs_in(team):
    token = token_of(invite(team, "preview@example.com", "researcher"))
    seen = team.client.get("/api/v1/invites/preview", params={"token": token})
    assert seen.status_code == 200 and seen.headers["cache-control"] == "no-store"
    assert seen.json()["role"] == "researcher" and seen.json()["invited_by_name"] == "Olivia" and seen.json()["state"] == "open"
    assert "email" not in seen.json()
    assert team.client.get("/api/v1/invites/preview", params={"token": "nope"}).status_code == 404


def test_the_person_the_link_was_for_joins_with_it_once(team):
    guest = team.person("Gabi")
    token = token_of(invite(team, guest.email, "researcher"))
    team.act_as(guest)
    joined = team.client.post("/api/v1/invites/accept", json={"token": token})
    assert joined.status_code == 200 and joined.json() == {"workspace_id": team.ws, "role": "researcher"}
    assert roles(team)["Gabi"] == "researcher"
    assert team.client.post("/api/v1/invites/accept", json={"token": token}).status_code == 410  # the link works once
    assert team.client.get("/api/v1/invites/preview", params={"token": token}).json()["state"] == "used"
    team.act_as(team.owner)
    assert team.client.get(f"{team.base}/invites").json() == []


def test_another_address_an_unverified_one_an_expired_and_a_made_up_link_all_fail(team):
    token = token_of(invite(team, "intended@example.com"))
    team.act_as(team.person("Other"))
    assert team.client.post("/api/v1/invites/accept", json={"token": token}).status_code == 403  # a different address
    assert team.client.post("/api/v1/invites/accept", json={"token": "made-up"}).status_code == 404
    unverified = team.person("Unverified", verified=False)
    with psycopg.connect(settings.database_url_admin) as admin:  # give the unverified person the invited address
        admin.execute('update neon_auth."user" set email = %s where id = %s', ("intended@example.com", unverified.id))
    team.act_as(unverified)
    assert team.client.post("/api/v1/invites/accept", json={"token": token}).status_code == 403  # an address nobody has proved is theirs
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("update workspace_invites set expires_at = now() - interval '1 day' where workspace_id = %s", (team.ws,))
    team.act_as(team.person("Late"))
    assert team.client.post("/api/v1/invites/accept", json={"token": token}).status_code == 410  # expired is said before the address is checked
    assert team.client.get("/api/v1/invites/preview", params={"token": token}).json()["state"] == "expired"


def test_an_expired_invite_is_refused_for_the_right_person(team):
    guest = team.person("Eve")
    token = token_of(invite(team, guest.email))
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("update workspace_invites set expires_at = now() - interval '1 minute' where workspace_id = %s", (team.ws,))
    team.act_as(guest)
    r = team.client.post("/api/v1/invites/accept", json={"token": token})
    assert r.status_code == 410 and "expired" in r.json()["detail"]
    assert team.client.get("/api/v1/me/invites").json() == []


def test_an_invite_also_shows_in_the_app_and_can_be_accepted_from_there(team):
    guest = team.person("Ines")
    invite(team, guest.email, "pm")
    team.act_as(guest)
    mine = team.client.get("/api/v1/me/invites").json()
    assert len(mine) == 1 and mine[0]["workspace_id"] == team.ws and mine[0]["role"] == "pm" and mine[0]["invited_by_name"] == "Olivia"
    joined = team.client.post(f"/api/v1/invites/{mine[0]['id']}/accept")
    assert joined.status_code == 200 and joined.json()["role"] == "pm"
    assert team.client.get("/api/v1/me/invites").json() == []
    other = team.person("Nosy")
    team.act_as(other)
    assert team.client.get("/api/v1/me/invites").json() == []
    assert team.client.post(f"/api/v1/invites/{mine[0]['id']}/accept").status_code == 410  # already used, and not theirs anyway


# ---------------------------------------------------------------- roles

def test_an_owner_changes_any_role_and_a_pm_changes_only_the_lower_ones(team):
    rita, vera, paul = team.join("researcher", "Rita"), team.join("viewer", "Vera"), team.join("pm", "Paul")
    patch = lambda who, role: team.client.patch(f"{team.base}/members/{who.id}", json={"role": role})  # noqa: E731
    assert patch(rita, "pm").status_code == 200 and roles(team)["Rita"] == "pm"
    team.act_as(paul)
    assert patch(vera, "researcher").status_code == 200 and roles(team)["Vera"] == "researcher"
    assert patch(vera, "owner").status_code == 403  # only an owner makes an owner
    assert patch(team.owner, "viewer").status_code == 403  # or changes one
    team.act_as(vera)
    assert patch(rita, "viewer").status_code == 403  # a researcher manages nobody
    team.act_as(team.owner)
    assert patch(paul, "owner").status_code == 200 and roles(team)["Paul"] == "owner"


def test_a_workspace_always_keeps_an_owner(team):
    paul = team.join("pm", "Paul")
    r = team.client.patch(f"{team.base}/members/{team.owner.id}", json={"role": "pm"})
    assert r.status_code == 409 and "at least one owner" in r.json()["detail"]
    assert team.client.delete(f"{team.base}/members/{team.owner.id}").status_code == 409  # nor can the only owner leave
    assert team.client.patch(f"{team.base}/members/{paul.id}", json={"role": "owner"}).status_code == 200
    assert team.client.patch(f"{team.base}/members/{team.owner.id}", json={"role": "pm"}).status_code == 200  # with a second owner it is fine
    assert roles(team) == {"Olivia": "pm", "Paul": "owner"}


def test_a_bad_role_or_someone_who_is_not_a_member_is_refused(team):
    assert team.client.patch(f"{team.base}/members/{uuid4()}", json={"role": "pm"}).status_code == 404
    assert team.client.patch(f"{team.base}/members/{team.owner.id}", json={"role": "boss"}).status_code == 422


# ---------------------------------------------------------------- removing and leaving

def test_an_owner_or_pm_removes_a_member_and_anyone_can_leave(team):
    rita, vera, paul = team.join("researcher", "Rita"), team.join("viewer", "Vera"), team.join("pm", "Paul")
    team.act_as(rita)
    assert team.client.delete(f"{team.base}/members/{vera.id}").status_code == 403  # a researcher removes nobody else
    assert team.client.delete(f"{team.base}/members/{rita.id}").status_code == 204  # but may leave
    assert team.client.get(f"{team.base}/members").status_code == 404  # and is out
    team.act_as(paul)
    assert team.client.delete(f"{team.base}/members/{vera.id}").status_code == 204
    assert team.client.delete(f"{team.base}/members/{team.owner.id}").status_code == 403  # a PM cannot remove an owner
    assert team.client.delete(f"{team.base}/members/{uuid4()}").status_code == 404
    assert roles(team) == {"Olivia": "owner", "Paul": "pm"}


def test_someone_removed_can_be_invited_back(team):
    vera = team.join("viewer", "Vera")
    assert team.client.delete(f"{team.base}/members/{vera.id}").status_code == 204
    assert invite(team, vera.email, "researcher").status_code == 201
    team.act_as(vera)
    assert team.client.post(f"/api/v1/invites/{team.client.get('/api/v1/me/invites').json()[0]['id']}/accept").json()["role"] == "researcher"
