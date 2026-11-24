"""A workspace's own Jira connection: Atlassian OAuth client, encrypted tokens, signed state, roles, rotating refresh
tokens, and sending a PRD. Atlassian is faked; the endpoint tests run on Neon and are skipped unless DATABASE_URL and
DATABASE_URL_ADMIN are set."""

import threading
import time
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import httpx
import psycopg
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app.api import integrations as api
from app.core import database
from app.core.auth import AuthUser, current_user
from app.core.config import Settings, get_settings
from app.integrations import jira, secrets as vault
from app.main import app

real = get_settings()
needs_db = pytest.mark.skipif(not (real.database_url and real.database_url_admin), reason="DATABASE_URL and DATABASE_URL_ADMIN are not set")

KEY = Fernet.generate_key().decode()
ORIGIN = "https://synapsed.example"
SETTINGS = Settings(atlassian_client_id="cid", atlassian_client_secret="csecret", atlassian_redirect_uri="https://api.example/api/v1/integrations/jira/callback",
                    integrations_secret_key=KEY, frontend_origin=ORIGIN)
SITE = {"id": "cloud-1", "name": "Acme", "url": "https://acme.atlassian.net"}
OTHER_SITE = {"id": "cloud-2", "name": "Beta", "url": "https://beta.atlassian.net"}
GATEWAY = "https://api.atlassian.com/ex/jira"


class Atlassian:
    """A fake Atlassian: the token endpoint (with rotating refresh tokens), site list, projects and issue creation."""

    def __init__(self):
        self.sites = [SITE]
        self.refresh_token = "r1"
        self.refreshes = 0
        self.refresh_delay = 0.0
        self.revoked = False
        self.issue = httpx.Response(201, json={"id": "1", "key": "SYN-42"})
        self.requests: list[tuple[str, str, dict]] = []

    def __call__(self, method, url, timeout=None, **kwargs):
        self.requests.append((method, url, kwargs))
        auth = kwargs.get("headers", {}).get("Authorization")
        if url == jira.TOKEN_URL:
            body = kwargs["json"]
            if body["grant_type"] == "authorization_code":
                return httpx.Response(200, json={"access_token": "a1", "refresh_token": "r1", "expires_in": 3600})
            time.sleep(self.refresh_delay)
            if self.revoked or body["refresh_token"] != self.refresh_token:
                return httpx.Response(403, json={"error": "invalid_grant"})
            self.refreshes += 1
            self.refresh_token = f"r{self.refreshes + 1}"
            return httpx.Response(200, json={"access_token": f"a{self.refreshes + 1}", "refresh_token": self.refresh_token, "expires_in": 3600})
        if url == jira.RESOURCES_URL:
            return httpx.Response(200, json=self.sites)
        if url.endswith("/rest/api/3/project/search"):
            return httpx.Response(200, json={"values": [{"key": "SYN", "name": "Synapsed"}, {"key": "OPS", "name": "Ops"}]})
        if url.endswith("/rest/api/3/project/SYN"):
            return httpx.Response(200, json={"key": "SYN", "name": "Synapsed", "issueTypes": [
                {"id": "1", "name": "Task"}, {"id": "2", "name": "Bug"}, {"id": "3", "name": "Sub-task", "subtask": True}]})
        if url.endswith("/rest/api/3/project/NOPE"):
            return httpx.Response(404, json={"errorMessages": ["No project could be found with key 'NOPE'."]})
        if url.endswith("/rest/api/3/issue") and method == "POST":
            return self.issue
        raise AssertionError(f"unexpected request {method} {url} {auth}")


@pytest.fixture
def atlassian(monkeypatch):
    fake = Atlassian()
    monkeypatch.setattr(jira.httpx, "request", fake)
    return fake


# ---------------------------------------------------------------- secrets (pure)

def test_tokens_round_trip_and_are_not_stored_in_clear():
    sealed = vault.encrypt(KEY, "refresh-secret")
    assert "refresh-secret" not in sealed and vault.decrypt(KEY, sealed) == "refresh-secret"
    with pytest.raises(vault.SecretsError):
        vault.decrypt(Fernet.generate_key().decode(), sealed)
    with pytest.raises(vault.SecretsError, match="valid Fernet key"):
        vault.encrypt("not a key", "x")


def test_state_is_signed_and_expires():
    state = vault.sign_state(KEY, {"w": "1", "u": "2"}, now=1000)
    assert vault.verify_state(KEY, state, now=1500)["w"] == "1"
    with pytest.raises(vault.SecretsError, match="expired"):
        vault.verify_state(KEY, state, now=1000 + vault.STATE_SECONDS + 1)
    with pytest.raises(vault.SecretsError, match="not issued"):
        vault.verify_state(Fernet.generate_key().decode(), state, now=1500)
    body, sig = state.split(".")
    forged = vault.sign_state(KEY, {"w": "9", "u": "2"}, now=1000).split(".")[0] + "." + sig
    with pytest.raises(vault.SecretsError, match="not issued"):
        vault.verify_state(KEY, forged, now=1500)
    for junk in ("", "abc", "a.b", "!!.??"):
        with pytest.raises(vault.SecretsError):
            vault.verify_state(KEY, junk, now=1500)


# ---------------------------------------------------------------- Atlassian client (pure)

def test_server_needs_every_atlassian_setting():
    assert jira.available(SETTINGS) and not jira.available(Settings(atlassian_client_id="")) and not jira.available(SETTINGS.model_copy(update={"integrations_secret_key": ""}))


def test_the_sign_in_link_asks_for_offline_access_and_carries_the_state():
    url = urlparse(jira.authorize_url(SETTINGS, "STATE"))
    query = parse_qs(url.query)
    assert f"{url.scheme}://{url.netloc}{url.path}" == jira.AUTHORIZE_URL
    assert query["client_id"] == ["cid"] and query["state"] == ["STATE"] and query["response_type"] == ["code"]
    assert query["audience"] == ["api.atlassian.com"] and "offline_access" in query["scope"][0].split()
    assert query["redirect_uri"] == [SETTINGS.atlassian_redirect_uri]


def test_the_client_talks_to_the_cloud_gateway_with_a_bearer_token(atlassian):
    assert jira.list_sites("tok") == [SITE]
    assert jira.list_projects("tok", "cloud-1") == [{"key": "SYN", "name": "Synapsed"}, {"key": "OPS", "name": "Ops"}]
    project = jira.get_project("tok", "cloud-1", "SYN")
    assert project["issue_types"] == [{"id": "1", "name": "Task"}, {"id": "2", "name": "Bug"}]  # no sub-task
    for _, url, kwargs in atlassian.requests:
        assert kwargs["headers"]["Authorization"] == "Bearer tok"
        assert url == jira.RESOURCES_URL or url.startswith(f"{GATEWAY}/cloud-1/rest/api/3/")


def test_code_exchange_and_refresh(atlassian):
    first = jira.exchange_code(SETTINGS, "the-code")
    assert first["access_token"] == "a1" and first["refresh_token"] == "r1"
    assert first["expires_at"] > datetime.now(timezone.utc) + timedelta(minutes=50)
    sent = atlassian.requests[0][2]["json"]
    assert sent["grant_type"] == "authorization_code" and sent["code"] == "the-code" and sent["client_secret"] == "csecret"
    assert jira.refresh(SETTINGS, "r1")["refresh_token"] == "r2"
    with pytest.raises(jira.ReconnectNeeded):
        jira.refresh(SETTINGS, "r1")  # the old one was spent


def test_issue_request_shape_and_result(atlassian):
    key, url = jira.create_issue("tok", "cloud-1", "https://acme.atlassian.net/", "SYN", "Task", "  Fix   export ", "# T\n- a")
    assert (key, url) == ("SYN-42", "https://acme.atlassian.net/browse/SYN-42")
    method, sent_url, kwargs = atlassian.requests[-1]
    assert (method, sent_url) == ("POST", f"{GATEWAY}/cloud-1/rest/api/3/issue")
    fields = kwargs["json"]["fields"]
    assert fields["project"] == {"key": "SYN"} and fields["summary"] == "Fix export" and fields["issuetype"] == {"name": "Task"}
    assert fields["description"]["type"] == "doc"


@pytest.mark.parametrize("response,error,message", [
    (httpx.Response(401, json={}), jira.ReconnectNeeded, "Connect Jira again"),
    (httpx.Response(403, json={}), jira.JiraError, "cannot create issues"),
    (httpx.Response(400, json={"errors": {"issuetype": "Issue type is invalid"}}), jira.JiraError, "Issue type is invalid"),
    (httpx.Response(404, json={"errorMessages": ["Project not found"]}), jira.JiraError, "Project not found"),
    (httpx.Response(500, text="<html>oops</html>"), jira.JiraError, "HTTP 500"),
    (httpx.Response(201, json={}), jira.JiraError, "without an issue key"),
])
def test_issue_failures_become_readable_errors(atlassian, response, error, message):
    atlassian.issue = response
    with pytest.raises(error, match=message):
        jira.create_issue("tok", "cloud-1", "https://acme.atlassian.net", "SYN", "Task", "x", "y")


def test_an_unreachable_jira_is_a_readable_error(monkeypatch):
    def down(*args, **kwargs):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(jira.httpx, "request", down)
    with pytest.raises(jira.JiraError, match="could not be reached"):
        jira.list_sites("tok")


# ---------------------------------------------------------------- endpoints

def sql(statement, params=()):
    with psycopg.connect(real.database_url_admin) as admin:
        cursor = admin.execute(statement, params)
        return cursor.fetchall() if cursor.description else None


@pytest.fixture
def world(monkeypatch, atlassian):
    monkeypatch.setattr(api, "get_settings", lambda: SETTINGS)
    who = SimpleNamespace(id=uuid4())
    app.dependency_overrides[current_user] = lambda: AuthUser(id=who.id)
    with TestClient(app, follow_redirects=False) as client:
        with database.user_tx(who.id) as conn:
            ws = conn.execute("select create_workspace('Jira test', 'Acme', 'SaaS') as id").fetchone()["id"]
            cid = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'C') returning id", (ws,)).fetchone()["id"]
            item = conn.execute("insert into roadmap_items (campaign_id, title, description, horizon, impact_score, confidence_score, ease_score) values (%s, 'Fix export', 'd', 'now', 5, 5, 5) returning id", (cid,)).fetchone()["id"]
            prd = conn.execute("insert into prds (roadmap_item_id, content, markdown) values (%s, %s, '# Fix export') returning id",
                               (item, Jsonb({"prd": {"title": "Fix export", "context": "c", "problem": "p", "goals": [], "user_stories": [], "acceptance_criteria": [], "out_of_scope": [], "success_metrics": []}, "evidence": []}))).fetchone()["id"]
        client.world = SimpleNamespace(who=who, ws=str(ws), prd=str(prd), owner=who.id, atlassian=atlassian,
                                       base=f"/api/v1/workspaces/{ws}/integrations")
        yield client
    app.dependency_overrides.clear()
    sql("delete from workspaces where id = %s", (ws,))


def add_member(w, role):
    member = uuid4()
    sql("insert into workspace_members (workspace_id, user_id, role) values (%s, %s, %s)", (w.ws, member, role))
    return member


def sign_in(client, code="the-code"):
    """Connect and come back from Atlassian; returns the redirect response."""
    w = client.world
    url = client.post(f"{w.base}/jira/connect", json={"origin": ORIGIN}).json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    return client.get("/api/v1/integrations/jira/callback", params={"code": code, "state": state})


def connect_fully(client):
    w = client.world
    assert sign_in(client).status_code == 303
    assert client.put(f"{w.base}/jira/target", json={"project_key": "SYN", "issue_type": "Task"}).status_code == 200


@needs_db
def test_connect_choose_project_and_send_a_prd(world):
    w = world.world
    status = world.get(w.base).json()["jira"]
    assert status["status"] == "not_connected" and status["available"] and status["can_manage"]

    back = sign_in(world)
    assert back.status_code == 303 and back.headers["location"] == f"{ORIGIN}/settings?jira=connected&workspace={w.ws}"
    status = world.get(w.base).json()["jira"]
    assert status["status"] == "needs_project" and status["site_name"] == "Acme" and status["site_url"] == SITE["url"]

    assert [p["key"] for p in world.get(f"{w.base}/jira/projects").json()] == ["SYN", "OPS"]
    assert world.get(f"{w.base}/jira/projects/SYN/issue-types").json() == [{"id": "1", "name": "Task"}, {"id": "2", "name": "Bug"}]
    assert world.put(f"{w.base}/jira/target", json={"project_key": "SYN", "issue_type": "Epic"}).status_code == 422
    assert world.put(f"{w.base}/jira/target", json={"project_key": "NOPE", "issue_type": "Task"}).status_code == 502
    set_ = world.put(f"{w.base}/jira/target", json={"project_key": "SYN", "issue_type": "Bug"})
    assert set_.status_code == 200 and set_.json() | {"available": True} == {
        "available": True, "status": "connected", "can_manage": True, "site_name": "Acme", "site_url": SITE["url"],
        "project_key": "SYN", "project_name": "Synapsed", "issue_type": "Bug"}

    sent = world.post(f"/api/v1/prds/{w.prd}/jira")
    assert sent.status_code == 200 and sent.json() == {"jira_issue_key": "SYN-42", "url": "https://acme.atlassian.net/browse/SYN-42"}
    issue = [r for r in w.atlassian.requests if r[1].endswith("/rest/api/3/issue")][-1]
    assert issue[1].startswith(f"{GATEWAY}/cloud-1/") and issue[2]["headers"]["Authorization"] == "Bearer a1"
    assert issue[2]["json"]["fields"]["issuetype"] == {"name": "Bug"}
    again = world.post(f"/api/v1/prds/{w.prd}/jira")
    assert again.status_code == 409 and "SYN-42" in again.json()["detail"]


@needs_db
def test_tokens_are_encrypted_and_never_returned(world):
    w = world.world
    connect_fully(world)
    stored = sql("select access_token, refresh_token from jira_connections where workspace_id = %s", (w.ws,))[0]
    assert "a1" != stored[0] and "r1" != stored[1] and vault.decrypt(KEY, stored[0]) == "a1" and vault.decrypt(KEY, stored[1]) == "r1"
    for path in (w.base, f"{w.base}/jira/sites", f"{w.base}/jira/projects"):
        text = world.get(path).text
        assert stored[0] not in text and stored[1] not in text and "access_token" not in text and "refresh_token" not in text


@needs_db
def test_only_owner_and_pm_can_change_the_connection(world):
    w = world.world
    connect_fully(world)
    w.who.id = add_member(w, "researcher")
    status = world.get(w.base).json()["jira"]
    assert status["status"] == "connected" and not status["can_manage"]
    assert world.post(f"{w.base}/jira/connect", json={"origin": ORIGIN}).status_code == 403
    assert world.get(f"{w.base}/jira/projects").status_code == 403
    assert world.put(f"{w.base}/jira/target", json={"project_key": "SYN", "issue_type": "Task"}).status_code == 403
    assert world.delete(f"{w.base}/jira").status_code == 403
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 403  # sending is for an owner or PM, like the connection
    w.who.id = add_member(w, "pm")
    assert world.get(f"{w.base}/jira/projects").status_code == 200
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 200
    w.who.id = uuid4()  # not in the workspace at all
    assert world.get(w.base).status_code == 404 and world.post(f"{w.base}/jira/connect", json={"origin": ORIGIN}).status_code == 404
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 404


@needs_db
def test_several_sites_ask_the_user_to_choose(world):
    w = world.world
    w.atlassian.sites = [SITE, OTHER_SITE]
    assert sign_in(world).headers["location"].startswith(f"{ORIGIN}/settings?jira=choose-site")
    assert world.get(w.base).json()["jira"]["status"] == "needs_site"
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 409
    assert {s["id"] for s in world.get(f"{w.base}/jira/sites").json()} == {"cloud-1", "cloud-2"}
    assert world.put(f"{w.base}/jira/site", json={"cloud_id": "elsewhere"}).status_code == 422
    chosen = world.put(f"{w.base}/jira/site", json={"cloud_id": "cloud-2"}).json()
    assert chosen["status"] == "needs_project" and chosen["site_name"] == "Beta"
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 409  # a project is still needed


@needs_db
def test_connecting_again_keeps_the_project_on_the_same_site(world):
    w = world.world
    connect_fully(world)
    assert sign_in(world).status_code == 303
    again = world.get(w.base).json()["jira"]
    assert again["status"] == "connected" and again["project_key"] == "SYN" and again["issue_type"] == "Task"
    w.atlassian.sites = [OTHER_SITE]
    sign_in(world)
    moved = world.get(w.base).json()["jira"]
    assert moved["status"] == "needs_project" and moved["site_name"] == "Beta" and moved["project_key"] is None


@needs_db
def test_refresh_tokens_rotate_and_the_new_one_is_stored(world):
    w = world.world
    connect_fully(world)
    sql("update jira_connections set expires_at = now() - interval '1 minute' where workspace_id = %s", (w.ws,))
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 200
    assert w.atlassian.refreshes == 1
    stored = sql("select access_token, refresh_token, expires_at from jira_connections where workspace_id = %s", (w.ws,))[0]
    assert vault.decrypt(KEY, stored[0]) == "a2" and vault.decrypt(KEY, stored[1]) == "r2" and stored[2] > datetime.now(timezone.utc)
    issue = [r for r in w.atlassian.requests if r[1].endswith("/rest/api/3/issue")][-1]
    assert issue[2]["headers"]["Authorization"] == "Bearer a2"
    sql("update jira_connections set expires_at = now() - interval '1 minute' where workspace_id = %s", (w.ws,))
    sql("update prds set jira_issue_key = null where id = %s", (w.prd,))
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 200 and w.atlassian.refreshes == 2  # r2 was accepted, so r3 followed


@needs_db
def test_two_requests_at_once_spend_the_refresh_token_only_once(world):
    w = world.world
    connect_fully(world)
    sql("update jira_connections set expires_at = now() - interval '1 minute' where workspace_id = %s", (w.ws,))
    w.atlassian.refresh_delay = 0.4
    tokens, errors = [], []

    def go():
        try:
            tokens.append(api.fresh_token(w.owner, w.ws)[1])
        except Exception as exc:  # noqa: BLE001 - reported below
            errors.append(exc)

    threads = [threading.Thread(target=go) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors and w.atlassian.refreshes == 1 and tokens == ["a2", "a2"]


@needs_db
def test_a_revoked_grant_asks_for_a_reconnect_and_connecting_again_fixes_it(world):
    w = world.world
    connect_fully(world)
    sql("update jira_connections set expires_at = now() - interval '1 minute' where workspace_id = %s", (w.ws,))
    w.atlassian.revoked = True
    r = world.post(f"/api/v1/prds/{w.prd}/jira")
    assert r.status_code == 409 and "Reconnect Jira" in r.json()["detail"]
    assert world.get(w.base).json()["jira"]["status"] == "reconnect"
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 409  # and no more calls are made with the dead token
    calls = len(w.atlassian.requests)
    world.post(f"/api/v1/prds/{w.prd}/jira")
    assert len(w.atlassian.requests) == calls
    w.atlassian.revoked = False
    w.atlassian.refresh_token = "r1"
    sign_in(world)
    assert world.get(w.base).json()["jira"]["status"] == "connected"  # same site and project as before
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 200


@needs_db
def test_jira_failures_leave_the_prd_unsent(world):
    w = world.world
    connect_fully(world)
    w.atlassian.issue = httpx.Response(400, json={"errors": {"issuetype": "Issue type is invalid"}})
    r = world.post(f"/api/v1/prds/{w.prd}/jira")
    assert r.status_code == 502 and "Issue type is invalid" in r.json()["detail"]
    assert world.get(f"/api/v1/prds/{w.prd}").json()["jira_issue_key"] is None
    w.atlassian.issue = httpx.Response(401, json={})  # Atlassian rejects the token itself
    r = world.post(f"/api/v1/prds/{w.prd}/jira")
    assert r.status_code == 409 and world.get(w.base).json()["jira"]["status"] == "reconnect"
    assert world.get(f"/api/v1/prds/{w.prd}").json()["jira_issue_key"] is None


@needs_db
def test_the_callback_refuses_forged_expired_and_foreign_requests(world, monkeypatch):
    w = world.world
    callback = "/api/v1/integrations/jira/callback"
    assert world.get(callback, params={"code": "c", "state": "junk"}).status_code == 400
    assert world.get(callback, params={"code": "c"}).status_code == 400
    expired = vault.sign_state(KEY, {"w": w.ws, "u": str(w.owner), "o": ORIGIN}, now=time.time() - 3600)
    assert world.get(callback, params={"code": "c", "state": expired}).status_code == 400
    elsewhere = vault.sign_state(KEY, {"w": w.ws, "u": str(w.owner), "o": "https://evil.example"})
    assert world.get(callback, params={"code": "c", "state": elsewhere}).status_code == 400
    assert world.post(f"{w.base}/jira/connect", json={"origin": "https://evil.example"}).status_code == 422
    assert sql("select count(*) from jira_connections where workspace_id = %s", (w.ws,))[0][0] == 0

    ok = vault.sign_state(KEY, {"w": w.ws, "u": str(w.owner), "o": ORIGIN})
    denied = world.get(callback, params={"error": "access_denied", "state": ok})
    assert denied.status_code == 303 and denied.headers["location"].startswith(f"{ORIGIN}/settings?jira=cancelled")

    researcher = add_member(w, "researcher")  # someone who is not allowed to connect cannot be signed in by a valid state
    state = vault.sign_state(KEY, {"w": w.ws, "u": str(researcher), "o": ORIGIN})
    r = world.get(callback, params={"code": "c", "state": state})
    assert r.headers["location"].startswith(f"{ORIGIN}/settings?jira=forbidden")
    assert sql("select count(*) from jira_connections where workspace_id = %s", (w.ws,))[0][0] == 0


@needs_db
def test_atlassian_errors_during_sign_in_go_back_to_settings(world, monkeypatch):
    w = world.world
    w.atlassian.sites = []
    assert sign_in(world).headers["location"].startswith(f"{ORIGIN}/settings?jira=no-site")
    monkeypatch.setattr(jira, "exchange_code", lambda settings, code: (_ for _ in ()).throw(jira.JiraError("down")))
    assert sign_in(world).headers["location"].startswith(f"{ORIGIN}/settings?jira=error")
    assert world.get(w.base).json()["jira"]["status"] == "not_connected"


@needs_db
def test_disconnect_forgets_the_tokens(world):
    w = world.world
    connect_fully(world)
    assert world.delete(f"{w.base}/jira").status_code == 204
    assert world.get(w.base).json()["jira"]["status"] == "not_connected"
    assert sql("select count(*) from jira_connections where workspace_id = %s", (w.ws,))[0][0] == 0
    r = world.post(f"/api/v1/prds/{w.prd}/jira")
    assert r.status_code == 409 and "Connect Jira in Settings" in r.json()["detail"]


@needs_db
def test_deleting_a_workspace_removes_its_connection(world):
    w = world.world
    connect_fully(world)
    assert world.delete(f"/api/v1/workspaces/{w.ws}").status_code == 204
    assert sql("select count(*) from jira_connections where workspace_id = %s", (w.ws,))[0][0] == 0


@needs_db
def test_a_server_without_the_atlassian_app_says_so(world, monkeypatch):
    w = world.world
    monkeypatch.setattr(api, "get_settings", lambda: Settings(atlassian_client_id=""))
    status = world.get(w.base).json()["jira"]
    assert status["available"] is False and status["status"] == "not_connected"
    assert world.post(f"{w.base}/jira/connect", json={"origin": ORIGIN}).status_code == 503
    assert world.post(f"/api/v1/prds/{w.prd}/jira").status_code == 503
