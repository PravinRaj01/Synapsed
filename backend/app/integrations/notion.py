"""Notion through a public integration (OAuth): sign-in links, token exchange, finding pages and creating a page.

A Notion token does not expire and has no refresh token, so a lost grant simply shows up as a 401 and the user connects
again. The integration can only see pages the person shared with it on Notion's consent screen, which is also where
the parent page for new pages is chosen from.
"""

import re
from urllib.parse import urlencode

import httpx

from app.core.config import Settings

AUTHORIZE_URL = "https://api.notion.com/v1/oauth/authorize"
TOKEN_URL = "https://api.notion.com/v1/oauth/token"
API = "https://api.notion.com/v1"
VERSION = "2022-06-28"
TIMEOUT = 20.0
TEXT_LIMIT = 2000  # Notion's limit for one piece of rich text
BLOCKS_PER_CALL = 100  # and for children in one request
MAX_BLOCKS = 300  # a PRD or report is a few dozen; this stops a runaway document


class NotionError(Exception):
    """A problem to show the user: a refused request, a page Notion cannot see, Notion being down."""


class ReconnectNeeded(NotionError):
    """Notion no longer honours the stored token (revoked, or the integration was removed); the user must connect again."""


def available(settings: Settings) -> bool:
    """Whether the server has the Notion integration and the key that protects stored tokens."""
    return all([settings.notion_client_id, settings.notion_client_secret, settings.notion_redirect_uri, settings.integrations_secret_key])


def authorize_url(settings: Settings, state: str) -> str:
    return AUTHORIZE_URL + "?" + urlencode({
        "client_id": settings.notion_client_id, "response_type": "code", "owner": "user",
        "redirect_uri": settings.notion_redirect_uri, "state": state})


def _send(method: str, url: str, **kwargs) -> httpx.Response:
    try:
        return httpx.request(method, url, timeout=TIMEOUT, **kwargs)
    except httpx.HTTPError as exc:
        raise NotionError("Notion could not be reached") from exc


def _message(response: httpx.Response) -> str:
    try:
        text = response.json().get("message")
    except (ValueError, AttributeError):
        text = None
    return str(text)[:300] if text else f"HTTP {response.status_code}"


def exchange_code(settings: Settings, code: str) -> dict:
    """The token endpoint's answer as {access_token, bot_id, workspace_id, workspace_name}."""
    response = _send("POST", TOKEN_URL, auth=(settings.notion_client_id, settings.notion_client_secret),
                     json={"grant_type": "authorization_code", "code": code, "redirect_uri": settings.notion_redirect_uri})
    if response.status_code in (400, 401, 403):
        raise NotionError("Notion did not accept the sign-in. Start again from Settings.")
    if response.status_code >= 400:
        raise NotionError("Notion could not sign you in. Try again shortly.")
    body = response.json()
    if not body.get("access_token"):
        raise NotionError("Notion answered without the token Synapsed needs")
    return {"access_token": body["access_token"], "bot_id": body.get("bot_id"), "workspace_id": body.get("workspace_id"),
            "workspace_name": body.get("workspace_name") or "Notion"}


def _call(method: str, path: str, token: str, **kwargs) -> dict:
    response = _send(method, f"{API}{path}", headers={"Authorization": f"Bearer {token}", "Notion-Version": VERSION, "Content-Type": "application/json"}, **kwargs)
    if response.status_code == 401:
        raise ReconnectNeeded("Notion no longer accepts this connection. Connect Notion again.")
    if response.status_code == 403:
        raise NotionError("This Notion connection is not allowed to do that")
    if response.status_code == 404:
        raise NotionError("Notion cannot see that page. Share it with the Synapsed integration, or connect again and tick it")
    if response.status_code == 429:
        raise NotionError("Notion is busy. Try again in a moment")
    if response.status_code >= 400:
        raise NotionError(f"Notion refused the request: {_message(response)}")
    return response.json()


def _page_title(page: dict) -> str:
    for prop in (page.get("properties") or {}).values():
        if prop.get("type") == "title":
            return "".join(t.get("plain_text", "") for t in prop.get("title", [])).strip() or "Untitled"
    return "Untitled"


def _summary(page: dict) -> dict:
    return {"id": page["id"], "title": _page_title(page), "url": page.get("url") or ""}


def search_pages(token: str, query: str = "") -> list[dict]:
    """Pages the integration can see, most recently edited first: [{id, title, url}]."""
    body = {"filter": {"property": "object", "value": "page"}, "sort": {"direction": "descending", "timestamp": "last_edited_time"}, "page_size": 25}
    if query.strip():
        body["query"] = query.strip()[:100]
    return [_summary(p) for p in _call("POST", "/search", token, json=body).get("results", []) if p.get("id") and not p.get("archived")]


def get_page(token: str, page_id: str) -> dict:
    return _summary(_call("GET", f"/pages/{page_id}", token))


def _plain(text: str) -> str:
    """Drop Markdown that Notion blocks do not take as text (inline code ticks, link targets)."""
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    return text.replace("`", "").strip()


def _rich(text: str) -> list[dict]:
    """Rich text from a line, with **bold** kept and each piece within Notion's length limit."""
    pieces: list[dict] = []
    for i, part in enumerate(re.split(r"\*\*(.+?)\*\*", _plain(text))):
        for start in range(0, len(part), TEXT_LIMIT):
            chunk = part[start:start + TEXT_LIMIT]
            if chunk:
                pieces.append({"type": "text", "text": {"content": chunk}, **({"annotations": {"bold": True}} if i % 2 else {})})
    return pieces or [{"type": "text", "text": {"content": " "}}]


def _block(kind: str, text: str, **extra) -> dict:
    return {"object": "block", "type": kind, kind: {"rich_text": _rich(text), **extra}}


def markdown_to_blocks(markdown: str) -> list[dict]:
    """The subset of Markdown a PRD or report uses (headings, bullets, numbers, checkboxes, quotes, paragraphs) as Notion blocks."""
    blocks: list[dict] = []
    for raw in markdown.splitlines():
        line = raw.rstrip()
        heading = re.match(r"^(#{1,6})\s+(.*)$", line)
        todo = re.match(r"^\s*[-*]\s+\[([ xX])\]\s+(.*)$", line)
        bullet = re.match(r"^\s*[-*]\s+(.*)$", line)
        number = re.match(r"^\s*\d+[.)]\s+(.*)$", line)
        if not line.strip() or not _plain(line.lstrip("#>-* ")):
            continue
        if heading:
            blocks.append(_block(f"heading_{min(len(heading.group(1)), 3)}", heading.group(2)))
        elif todo:
            blocks.append(_block("to_do", todo.group(2), checked=todo.group(1) != " "))
        elif bullet:
            blocks.append(_block("bulleted_list_item", bullet.group(1)))
        elif number:
            blocks.append(_block("numbered_list_item", number.group(1)))
        elif line.startswith(">"):
            blocks.append(_block("quote", line.lstrip("> ")))
        else:
            blocks.append(_block("paragraph", line))
    if len(blocks) > MAX_BLOCKS:
        blocks = blocks[:MAX_BLOCKS] + [_block("paragraph", "The rest was left out because it is very long.")]
    return blocks or [_block("paragraph", " ")]


def create_page(token: str, parent_page_id: str, title: str, markdown: str) -> tuple[str, str]:
    """Create a page under the parent and return (page id, its URL). Long content goes in over several requests."""
    blocks = markdown_to_blocks(markdown)
    page = _call("POST", "/pages", token, json={
        "parent": {"page_id": parent_page_id},
        "properties": {"title": {"title": _rich(" ".join(title.split())[:200] or "Untitled")}},
        "children": blocks[:BLOCKS_PER_CALL]})
    if not page.get("id"):
        raise NotionError("Notion answered without a page")
    for start in range(BLOCKS_PER_CALL, len(blocks), BLOCKS_PER_CALL):
        _call("PATCH", f"/blocks/{page['id']}/children", token, json={"children": blocks[start:start + BLOCKS_PER_CALL]})
    return page["id"], page.get("url") or ""
