"""A workspace's own Notion connection: the OAuth client, the Markdown to Notion blocks conversion, encrypted tokens,
roles, sending a PRD and the executive report. Notion is faked; the endpoint tests run on Neon and are skipped unless
DATABASE_URL and DATABASE_URL_ADMIN are set."""

from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import httpx
import psycopg
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from ai_pipeline import executive
from app.api import notion_integration as api
from app.core import database
from app.core.auth import AuthUser, current_user
from app.core.config import Settings, get_settings
from app.integrations import notion, secrets as vault
from app.main import app

real = get_settings()
needs_db = pytest.mark.skipif(not (real.database_url and real.database_url_admin), reason="DATABASE_URL and DATABASE_URL_ADMIN are not set")

KEY = Fernet.generate_key().decode()
ORIGIN = "https://synapsed.example"
PAGE1 = "1a2b3c4d-0000-4000-8000-000000000001"  # Notion ids are UUIDs
PAGE2 = "1a2b3c4d-0000-4000-8000-000000000002"
SETTINGS = Settings(notion_client_id="nid", notion_client_secret="nsecret", notion_redirect_uri="https://api.example/api/v1/integrations/notion/callback",
                    integrations_secret_key=KEY, frontend_origin=ORIGIN)


def page(page_id=PAGE1, title="Product docs", archived=False):
    return {"object": "page", "id": page_id, "url": f"https://www.notion.so/{page_id}", "archived": archived,
            "properties": {"title": {"type": "title", "title": [{"plain_text": title}]}} if title is not None else {}}


class Notion:
    """A fake Notion: the token endpoint, search, one readable page, and page and block creation."""

    def __init__(self):
        self.workspace_id = "nw-1"
        self.revoked = False
        self.requests: list[tuple[str, str, dict]] = []
        self.created: list[dict] = []
        self.appended: list[dict] = []
        self.pages = [page(PAGE1, "Product docs"), page(PAGE2, "Research notes"), page("old", "Gone", archived=True)]

    def __call__(self, method, url, timeout=None, **kwargs):
        self.requests.append((method, url, kwargs))
        if url == notion.TOKEN_URL:
            if kwargs["json"]["code"] == "bad":
                return httpx.Response(400, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"access_token": "nt1", "bot_id": "bot-1", "workspace_id": self.workspace_id, "workspace_name": "Acme Notion"})
        if self.revoked:
            return httpx.Response(401, json={"message": "API token is invalid."})
        path = url[len(notion.API):]
        if path == "/search":
            query = kwargs["json"].get("query", "").lower()
            def title(p):
                return "".join(t["plain_text"] for t in p["properties"].get("title", {}).get("title", [])).lower()

            return httpx.Response(200, json={"results": [p for p in self.pages if query in title(p)]})
        if method == "GET" and path.startswith("/pages/"):
            found = next((p for p in self.pages if p["id"] == path.rsplit("/", 1)[1]), None)
            return httpx.Response(200, json=found) if found else httpx.Response(404, json={"message": "Could not find page"})
        if method == "POST" and path == "/pages":
            self.created.append(kwargs["json"])
            return httpx.Response(200, json={"id": "new-1", "url": "https://www.notion.so/new-1"})
        if method == "PATCH" and path == "/blocks/new-1/children":
            self.appended.append(kwargs["json"])
            return httpx.Response(200, json={})
        raise AssertionError(f"unexpected request {method} {url}")


@pytest.fixture
def fake(monkeypatch):
    server = Notion()
    monkeypatch.setattr(notion.httpx, "request", server)
    return server


# ---------------------------------------------------------------- the client (pure)

def test_server_needs_every_notion_setting():
    assert notion.available(SETTINGS) and not notion.available(Settings(notion_client_id="")) and not notion.available(SETTINGS.model_copy(update={"integrations_secret_key": ""}))
    assert not notion.available(SETTINGS.model_copy(update={"notion_client_secret": ""}))


def test_the_sign_in_link_asks_for_a_user_owned_grant_and_carries_the_state():
    url = urlparse(notion.authorize_url(SETTINGS, "STATE"))
    query = parse_qs(url.query)
    assert f"{url.scheme}://{url.netloc}{url.path}" == notion.AUTHORIZE_URL
    assert query["client_id"] == ["nid"] and query["state"] == ["STATE"] and query["response_type"] == ["code"] and query["owner"] == ["user"]
    assert query["redirect_uri"] == [SETTINGS.notion_redirect_uri]


def test_code_exchange_uses_basic_auth_and_returns_the_workspace(fake):
    got = notion.exchange_code(SETTINGS, "the-code")
    assert got == {"access_token": "nt1", "bot_id": "bot-1", "workspace_id": "nw-1", "workspace_name": "Acme Notion"}
    _, _, sent = fake.requests[0]
    assert sent["auth"] == ("nid", "nsecret") and sent["json"] == {"grant_type": "authorization_code", "code": "the-code", "redirect_uri": SETTINGS.notion_redirect_uri}
    with pytest.raises(notion.NotionError, match="did not accept"):
        notion.exchange_code(SETTINGS, "bad")


def test_search_lists_pages_by_title_without_archived_ones(fake):
    assert notion.search_pages("tok") == [
        {"id": PAGE1, "title": "Product docs", "url": f"https://www.notion.so/{PAGE1}"},
        {"id": PAGE2, "title": "Research notes", "url": f"https://www.notion.so/{PAGE2}"}]
    assert [p["id"] for p in notion.search_pages("tok", "  research ")] == [PAGE2]
    body = [r for r in fake.requests if r[1].endswith("/search")][-1][2]
    assert body["headers"]["Authorization"] == "Bearer tok" and body["headers"]["Notion-Version"] == notion.VERSION
    assert body["json"]["filter"] == {"property": "object", "value": "page"} and body["json"]["query"] == "research"


def test_a_page_without_a_title_is_untitled(fake):
    fake.pages = [page("x", None)]
    assert notion.search_pages("tok")[0]["title"] == "Untitled"


def test_each_failure_says_what_to_do(fake):
    with pytest.raises(notion.NotionError, match="Share it with the Synapsed integration"):
        notion.get_page("tok", "missing")
    fake.revoked = True
    with pytest.raises(notion.ReconnectNeeded, match="Connect Notion again"):
        notion.search_pages("tok")


def test_an_unreachable_notion_is_reported(monkeypatch):
    def down(*args, **kwargs):
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(notion.httpx, "request", down)
    with pytest.raises(notion.NotionError, match="could not be reached"):
        notion.search_pages("tok")


# ---------------------------------------------------------------- Markdown to blocks (pure)

def kinds(markdown):
    return [b["type"] for b in notion.markdown_to_blocks(markdown)]


def text_of(block):
    return "".join(t["text"]["content"] for t in block[block["type"]]["rich_text"])


def test_a_prd_becomes_headings_lists_checkboxes_quotes_and_paragraphs():
    md = "# Title\n## Goals\n#### Deep\n- first\n* second\n- [ ] open\n- [x] done\n1. step\n2) next\n> a quote\nplain text\n"
    blocks = notion.markdown_to_blocks(md)
    assert [b["type"] for b in blocks] == ["heading_1", "heading_2", "heading_3", "bulleted_list_item", "bulleted_list_item", "to_do", "to_do",
                                           "numbered_list_item", "numbered_list_item", "quote", "paragraph"]
    assert [text_of(b) for b in blocks][:4] == ["Title", "Goals", "Deep", "first"]
    assert [blocks[5]["to_do"]["checked"], blocks[6]["to_do"]["checked"]] == [False, True]
    assert text_of(blocks[9]) == "a quote"


def test_bold_is_kept_and_other_markup_is_dropped():
    [block] = notion.markdown_to_blocks("Fix **export** now, see [the docs](https://x.example) and `code`")
    pieces = block["paragraph"]["rich_text"]
    assert [(p["text"]["content"], bool(p.get("annotations"))) for p in pieces] == [("Fix ", False), ("export", True), (" now, see the docs and code", False)]


def test_blank_lines_and_empty_markers_are_skipped_and_nothing_gives_one_blank_paragraph():
    assert kinds("\n\n- \n#\n") == ["paragraph"]
    assert kinds("") == ["paragraph"]


def test_a_long_line_is_split_to_notions_text_limit():
    [block] = notion.markdown_to_blocks("x" * 4500)
    sizes = [len(t["text"]["content"]) for t in block["paragraph"]["rich_text"]]
    assert sizes == [2000, 2000, 500]


def test_a_runaway_document_is_cut_and_says_so():
    blocks = notion.markdown_to_blocks("\n".join(f"- item {i}" for i in range(notion.MAX_BLOCKS + 50)))
    assert len(blocks) == notion.MAX_BLOCKS + 1 and "left out" in text_of(blocks[-1])


def test_creating_a_page_sends_the_first_hundred_blocks_then_appends_the_rest(fake):
    markdown = "\n".join(f"- item {i}" for i in range(230))
    page_id, url = notion.create_page("tok", "parent-1", "  A   long   title ", markdown)
    assert (page_id, url) == ("new-1", "https://www.notion.so/new-1")
    [created] = fake.created
    assert created["parent"] == {"page_id": "parent-1"} and len(created["children"]) == 100
    assert created["properties"]["title"]["title"][0]["text"]["content"] == "A long title"
    assert [len(a["children"]) for a in fake.appended] == [100, 30]


# ---------------------------------------------------------------- the report as Markdown (pure)

REPORT = {
    "campaign": "Q3", "numbers": {"sources": 2, "insights": 4, "themes": 2, "segments": 2, "critical": 2, "feature_requests": 1, "roadmap_items": 2},
    "health": {"score": 55, "label": "Needs attention", "insights": 4, "negative": 2, "weighted_negative": 1.8, "formula": "100 minus the weighted share."},
    "summary": "Customers mostly raised Slow export.",
    "top_themes": [{"label": "Slow export", "business_impact": 100.0, "frequency": 3, "horizon": "now", "recommendation": "Fix export", "detail": "Make it fast",
                    "quotes": 3, "sources": 2, "confidence_score": 5}],
    "matrix": [{"title": "Fix export", "impact_score": 10, "ease_score": 4, "quadrant": "big_bet"}],
    "plan": {"now": [{"title": "Fix export", "outcome": "Addresses 3 pain points from 2 sources, 75% of everything customers raised."}], "next": [], "later": []},
}


def test_the_report_markdown_has_every_section_and_only_the_reports_facts():
    md = executive.markdown(REPORT)
    assert md.startswith("# Q3: executive report")
    assert "**Product health: 55 / 100 (Needs attention).**" in md and "2 of 4 pain points and requests are negative" in md
    assert "- 2 approved sources" in md and "- 2 critical (severity 4 or 5)" in md
    assert "## Summary\nCustomers mostly raised Slow export." in md
    assert "Slow export: impact 100 / 100, 3 mentions (Now)" in md and "- Recommendation: Fix export. Make it fast" in md
    assert "- Evidence: 3 quotes from 2 sources, confidence 5 of 10" in md
    assert "### Big bets\n- Fix export (I 10, E 4)" in md and "### Quick wins\n- Nothing here." in md
    assert "### Now\n- Fix export: Addresses 3 pain points" in md and "### Next\n- Nothing planned." in md


def test_a_report_with_no_score_or_summary_says_so():
    empty = {**REPORT, "summary": None, "top_themes": [], "matrix": [], "numbers": {**REPORT["numbers"], "roadmap_items": 0},
             "health": {"score": None, "label": None, "insights": 0, "negative": 0, "weighted_negative": 0.0, "formula": "f"}}
    md = executive.markdown(empty)
    assert "not scored yet" in md and "## Summary" not in md and "## Priority matrix" not in md and "## Now, next, later" not in md


# ---------------------------------------------------------------- endpoints

def sql(statement, params=()):
    with psycopg.connect(real.database_url_admin) as admin:
        cursor = admin.execute(statement, params)
        return cursor.fetchall() if cursor.description else None


@pytest.fixture
def world(monkeypatch, fake):
    monkeypatch.setattr(api, "get_settings", lambda: SETTINGS)
    who = SimpleNamespace(id=uuid4())
    app.dependency_overrides[current_user] = lambda: AuthUser(id=who.id)
    with TestClient(app, follow_redirects=False) as client:
        with database.user_tx(who.id) as conn:
            ws = conn.execute("select create_workspace('Notion test', 'Acme', 'SaaS') as id").fetchone()["id"]
            cid = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'C') returning id", (ws,)).fetchone()["id"]
            item = conn.execute("insert into roadmap_items (campaign_id, title, description, horizon, impact_score, confidence_score, ease_score) values (%s, 'Fix export', 'd', 'now', 5, 5, 5) returning id", (cid,)).fetchone()["id"]
            prd = conn.execute("insert into prds (roadmap_item_id, content, markdown) values (%s, %s, '# Fix export\n- one') returning id",
                               (item, Jsonb({"prd": {"title": "Fix export", "context": "c", "problem": "p", "goals": [], "user_stories": [], "acceptance_criteria": [], "out_of_scope": [], "success_metrics": []}, "evidence": []}))).fetchone()["id"]
        client.world = SimpleNamespace(who=who, ws=str(ws), campaign=str(cid), prd=str(prd), fake=fake, base=f"/api/v1/workspaces/{ws}/integrations")
        yield client
    app.dependency_overrides.clear()
    sql("delete from workspaces where id = %s", (ws,))


def add_member(w, role):
    member = uuid4()
    sql("insert into workspace_members (workspace_id, user_id, role) values (%s, %s, %s)", (w.ws, member, role))
    return member


def sign_in(client, code="the-code"):
    """Connect and come back from Notion; returns the redirect response."""
    w = client.world
    url = client.post(f"{w.base}/notion/connect", json={"origin": ORIGIN}).json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    return client.get("/api/v1/integrations/notion/callback", params={"code": code, "state": state})


def connect_fully(client, page_id=PAGE1):
    w = client.world
    assert sign_in(client).status_code == 303
    assert client.put(f"{w.base}/notion/target", json={"page_id": page_id}).status_code == 200


def status_of(client):
    return client.get(client.world.base).json()["notion"]


@needs_db
def test_connect_choose_a_page_and_send_a_prd(world):
    w = world.world
    assert status_of(world) == {"available": True, "status": "not_connected", "can_manage": True, "workspace_name": None, "page_title": None}
    back = sign_in(world)
    assert back.status_code == 303 and back.headers["location"] == f"{ORIGIN}/settings?notion=connected&workspace={w.ws}"
    assert status_of(world)["status"] == "needs_page" and status_of(world)["workspace_name"] == "Acme Notion"
    assert world.post(f"/api/v1/prds/{w.prd}/notion").status_code == 409  # a page is still needed

    assert [p["title"] for p in world.get(f"{w.base}/notion/pages").json()] == ["Product docs", "Research notes"]
    assert [p["id"] for p in world.get(f"{w.base}/notion/pages", params={"q": "research"}).json()] == [PAGE2]
    assert world.put(f"{w.base}/notion/target", json={"page_id": "not-visible-page"}).status_code == 502
    chosen = world.put(f"{w.base}/notion/target", json={"page_id": PAGE1})
    assert chosen.status_code == 200 and chosen.json() == {"available": True, "status": "connected", "can_manage": True, "workspace_name": "Acme Notion", "page_title": "Product docs"}

    sent = world.post(f"/api/v1/prds/{w.prd}/notion")
    assert sent.status_code == 200 and sent.json() == {"url": "https://www.notion.so/new-1"}
    [created] = w.fake.created
    assert created["parent"] == {"page_id": PAGE1} and [c["type"] for c in created["children"]] == ["heading_1", "bulleted_list_item"]
    assert created["properties"]["title"]["title"][0]["text"]["content"] == "Fix export"
    assert world.get(f"/api/v1/prds/{w.prd}").json()["notion_url"] == "https://www.notion.so/new-1"
    again = world.post(f"/api/v1/prds/{w.prd}/notion")
    assert again.status_code == 409 and "already sent" in again.json()["detail"]
    assert len(w.fake.created) == 1


@needs_db
def test_the_report_can_be_sent_to_notion_each_time_as_a_new_page(world):
    w = world.world
    assert world.post(f"/api/v1/campaigns/{w.campaign}/executive-report/notion").status_code == 409  # not connected
    connect_fully(world)
    for _ in range(2):
        sent = world.post(f"/api/v1/campaigns/{w.campaign}/executive-report/notion")
        assert sent.status_code == 200 and sent.json() == {"url": "https://www.notion.so/new-1"}
    first = w.fake.created[0]
    assert len(w.fake.created) == 2
    assert first["properties"]["title"]["title"][0]["text"]["content"] == "C: executive report"
    assert first["children"][0]["type"] == "heading_1" and text_of(first["children"][0]) == "C: executive report"


@needs_db
def test_the_token_is_encrypted_and_never_returned(world):
    w = world.world
    connect_fully(world)
    [(stored,)] = sql("select access_token from notion_connections where workspace_id = %s", (w.ws,))
    assert stored != "nt1" and vault.decrypt(KEY, stored) == "nt1"
    for path in (w.base, f"{w.base}/notion/pages"):
        text = world.get(path).text
        assert stored not in text and "nt1" not in text and "access_token" not in text
    assert [r for r in w.fake.requests if r[1].endswith("/search")][-1][2]["headers"]["Authorization"] == "Bearer nt1"


@needs_db
def test_only_owner_and_pm_can_change_the_connection_and_send(world):
    w = world.world
    connect_fully(world)
    w.who.id = add_member(w, "researcher")
    status = status_of(world)
    assert status["status"] == "connected" and not status["can_manage"]
    assert world.post(f"{w.base}/notion/connect", json={"origin": ORIGIN}).status_code == 403
    assert world.get(f"{w.base}/notion/pages").status_code == 403
    assert world.put(f"{w.base}/notion/target", json={"page_id": PAGE1}).status_code == 403
    assert world.delete(f"{w.base}/notion").status_code == 403
    assert world.post(f"/api/v1/prds/{w.prd}/notion").status_code == 403  # sending is for an owner or PM, like the connection
    assert world.post(f"/api/v1/campaigns/{w.campaign}/executive-report/notion").status_code == 403
    w.who.id = add_member(w, "pm")
    assert world.get(f"{w.base}/notion/pages").status_code == 200
    assert world.post(f"/api/v1/prds/{w.prd}/notion").status_code == 200
    assert world.post(f"/api/v1/campaigns/{w.campaign}/executive-report/notion").status_code == 200
    w.who.id = uuid4()  # not in the workspace at all
    assert world.get(w.base).status_code == 404 and world.post(f"{w.base}/notion/connect", json={"origin": ORIGIN}).status_code == 404
    assert world.post(f"/api/v1/prds/{w.prd}/notion").status_code == 404
    assert world.post(f"/api/v1/campaigns/{w.campaign}/executive-report/notion").status_code == 404


@needs_db
def test_connecting_again_to_the_same_notion_keeps_the_page_and_another_one_starts_over(world):
    w = world.world
    connect_fully(world)
    assert sign_in(world).status_code == 303
    assert status_of(world)["status"] == "connected" and status_of(world)["page_title"] == "Product docs"
    w.fake.workspace_id = "nw-2"
    sign_in(world)
    assert status_of(world)["status"] == "needs_page" and status_of(world)["page_title"] is None


@needs_db
def test_a_revoked_connection_asks_to_reconnect_everywhere(world):
    w = world.world
    connect_fully(world)
    w.fake.revoked = True
    send = world.post(f"/api/v1/prds/{w.prd}/notion")
    assert send.status_code == 409 and "Reconnect Notion" in send.json()["detail"]
    assert status_of(world)["status"] == "reconnect"
    assert world.post(f"/api/v1/campaigns/{w.campaign}/executive-report/notion").status_code == 409
    assert world.get(f"{w.base}/notion/pages").status_code == 409
    w.fake.revoked = False
    assert sign_in(world).status_code == 303
    assert status_of(world)["status"] == "connected" and status_of(world)["page_title"] == "Product docs"  # connecting again recovers it, page kept
    assert world.post(f"/api/v1/prds/{w.prd}/notion").status_code == 200


@needs_db
def test_a_notion_error_while_sending_is_a_502_and_the_prd_stays_unsent(world):
    w = world.world
    connect_fully(world)
    w.fake.pages = []  # the parent page is no longer visible
    original = w.fake.__call__

    def refuse_creation(method, url, timeout=None, **kwargs):
        if method == "POST" and url.endswith("/pages"):
            return httpx.Response(400, json={"message": "Parent is not accessible"})
        return original(method, url, timeout=timeout, **kwargs)

    notion.httpx.request = refuse_creation
    send = world.post(f"/api/v1/prds/{w.prd}/notion")
    assert send.status_code == 502 and "Parent is not accessible" in send.json()["detail"]
    assert world.get(f"/api/v1/prds/{w.prd}").json()["notion_url"] is None


@needs_db
def test_the_callback_refuses_bad_states_and_foreign_links(world):
    w = world.world
    assert world.get("/api/v1/integrations/notion/callback", params={"code": "x", "state": "junk"}).status_code == 400
    jira_state = vault.sign_state(KEY, {"w": w.ws, "u": str(w.who.id), "o": ORIGIN, "n": "1"})  # a sign-in link made for Jira
    assert world.get("/api/v1/integrations/notion/callback", params={"code": "x", "state": jira_state}).status_code == 400
    elsewhere = vault.sign_state(KEY, {"p": "notion", "w": w.ws, "u": str(w.who.id), "o": "https://evil.example", "n": "1"})
    assert world.get("/api/v1/integrations/notion/callback", params={"code": "x", "state": elsewhere}).status_code == 400
    assert world.post(f"{w.base}/notion/connect", json={"origin": "https://evil.example"}).status_code == 422


@needs_db
def test_cancelling_or_a_bad_code_comes_back_with_a_message_and_stores_nothing(world):
    w = world.world
    url = world.post(f"{w.base}/notion/connect", json={"origin": ORIGIN}).json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    cancelled = world.get("/api/v1/integrations/notion/callback", params={"error": "access_denied", "state": state})
    assert cancelled.headers["location"] == f"{ORIGIN}/settings?notion=cancelled&workspace={w.ws}"
    failed = world.get("/api/v1/integrations/notion/callback", params={"code": "bad", "state": state})
    assert failed.headers["location"] == f"{ORIGIN}/settings?notion=error&workspace={w.ws}"
    assert status_of(world)["status"] == "not_connected"


@needs_db
def test_disconnecting_forgets_the_connection(world):
    w = world.world
    connect_fully(world)
    assert world.delete(f"{w.base}/notion").status_code == 204
    assert status_of(world)["status"] == "not_connected"
    assert sql("select count(*) from notion_connections where workspace_id = %s", (w.ws,))[0][0] == 0
    assert world.post(f"/api/v1/prds/{w.prd}/notion").status_code == 409


@needs_db
def test_an_unconfigured_server_says_so(world, monkeypatch):
    w = world.world
    monkeypatch.setattr(api, "get_settings", lambda: Settings(notion_client_id=""))
    assert status_of(world)["available"] is False
    assert world.post(f"{w.base}/notion/connect", json={"origin": ORIGIN}).status_code == 503


def test_the_report_markdown_names_who_is_affected_only_when_there_are_personas():
    assert "## Who is affected" not in executive.markdown(REPORT)
    withp = {**REPORT, "personas": [{"name": "The Finance Admin", "segment": "Enterprise", "weight": 3.0, "pain_points": 2, "share": 50,
                                     "frustrations": ["Slow exports", "CSV merging"]}]}
    md = executive.markdown(withp)
    assert "## Who is affected" in md and "- The Finance Admin (Enterprise): 2 pain points, 50%. Frustrations: Slow exports; CSV merging" in md
