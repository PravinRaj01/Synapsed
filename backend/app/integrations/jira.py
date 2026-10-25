"""Jira through Atlassian OAuth 2.0 (3LO): sign-in links, token exchange and refresh, sites, projects and issue creation.

Every call goes through `https://api.atlassian.com/ex/jira/{cloudid}`, the gateway an OAuth token is valid for.
"""

import re
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx

from app.core.config import Settings

AUTHORIZE_URL = "https://auth.atlassian.com/authorize"
TOKEN_URL = "https://auth.atlassian.com/oauth/token"
RESOURCES_URL = "https://api.atlassian.com/oauth/token/accessible-resources"
GATEWAY = "https://api.atlassian.com/ex/jira"
SCOPES = "read:jira-work write:jira-work offline_access"
TIMEOUT = 20.0
MAX_TEXT = 30000  # Jira limits descriptions to about 32,767 characters
MAX_SUMMARY = 250


class JiraError(Exception):
    """A problem to show the user: a refused request, an unknown project, Jira being down."""


class ReconnectNeeded(JiraError):
    """Atlassian no longer honours the stored grant (revoked, expired or replaced); the user must connect again."""


def available(settings: Settings) -> bool:
    """Whether the server has the Atlassian app and the key that protects stored tokens."""
    return all([settings.atlassian_client_id, settings.atlassian_client_secret, settings.atlassian_redirect_uri,
                settings.integrations_secret_key])


def authorize_url(settings: Settings, state: str) -> str:
    return AUTHORIZE_URL + "?" + urlencode({
        "audience": "api.atlassian.com", "client_id": settings.atlassian_client_id, "scope": SCOPES,
        "redirect_uri": settings.atlassian_redirect_uri, "state": state, "response_type": "code", "prompt": "consent"})


def _send(method: str, url: str, **kwargs) -> httpx.Response:
    try:
        return httpx.request(method, url, timeout=TIMEOUT, **kwargs)
    except httpx.HTTPError as exc:
        raise JiraError("Jira could not be reached") from exc


def _messages(response: httpx.Response) -> str:
    try:
        detail = response.json()
        messages = detail.get("errorMessages") or list((detail.get("errors") or {}).values())
    except (ValueError, AttributeError):
        messages = []
    return "; ".join(str(m) for m in messages)[:300] or f"HTTP {response.status_code}"


def _tokens(response: httpx.Response) -> dict:
    """The token endpoint's answer as {access_token, refresh_token, expires_at}."""
    if response.status_code in (400, 401, 403):
        raise ReconnectNeeded("Atlassian no longer accepts this connection. Connect Jira again.")
    if response.status_code >= 400:
        raise JiraError("Atlassian could not sign you in. Try again shortly.")
    body = response.json()
    if not body.get("access_token") or not body.get("refresh_token"):
        raise JiraError("Atlassian answered without the tokens Synapsed needs")
    return {"access_token": body["access_token"], "refresh_token": body["refresh_token"],
            "expires_at": datetime.now(timezone.utc) + timedelta(seconds=int(body.get("expires_in", 3600)))}


def exchange_code(settings: Settings, code: str) -> dict:
    return _tokens(_send("POST", TOKEN_URL, json={
        "grant_type": "authorization_code", "client_id": settings.atlassian_client_id,
        "client_secret": settings.atlassian_client_secret, "code": code, "redirect_uri": settings.atlassian_redirect_uri}))


def refresh(settings: Settings, refresh_token: str) -> dict:
    """Spend a refresh token. The answer carries the NEXT refresh token; the caller must store it at once."""
    return _tokens(_send("POST", TOKEN_URL, json={
        "grant_type": "refresh_token", "client_id": settings.atlassian_client_id,
        "client_secret": settings.atlassian_client_secret, "refresh_token": refresh_token}))


def _get(url: str, token: str, **kwargs) -> httpx.Response:
    response = _send("GET", url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"}, **kwargs)
    if response.status_code == 401:
        raise ReconnectNeeded("Jira no longer accepts this connection. Connect Jira again.")
    if response.status_code == 403:
        raise JiraError("This Atlassian account cannot do that in Jira")
    if response.status_code >= 400:
        raise JiraError(f"Jira refused the request: {_messages(response)}")
    return response


def list_sites(token: str) -> list[dict]:
    """The Jira sites the user granted: [{id, name, url}]."""
    return [{"id": s["id"], "name": s.get("name") or s["url"], "url": s["url"].rstrip("/")}
            for s in _get(RESOURCES_URL, token).json() if s.get("id") and s.get("url")]


def list_projects(token: str, cloud_id: str) -> list[dict]:
    response = _get(f"{GATEWAY}/{cloud_id}/rest/api/3/project/search", token, params={"orderBy": "name", "maxResults": 100})
    return [{"key": p["key"], "name": p["name"]} for p in response.json().get("values", [])]


def get_project(token: str, cloud_id: str, key: str) -> dict:
    """{key, name, issue_types: [{id, name}]} for one project; sub-task types are left out (they need a parent)."""
    response = _get(f"{GATEWAY}/{cloud_id}/rest/api/3/project/{key}", token)
    body = response.json()
    return {"key": body["key"], "name": body["name"],
            "issue_types": [{"id": t["id"], "name": t["name"]} for t in body.get("issueTypes", []) if not t.get("subtask")]}


def _plain(text: str) -> str:
    """Drop Markdown emphasis markers; Jira's document format is built from nodes, not markup."""
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"(?<![\w])_(.+?)_(?![\w])", r"\1", text)
    return text.replace("`", "").strip()


def _paragraph(text: str) -> dict:
    return {"type": "paragraph", "content": [{"type": "text", "text": text}]}


def markdown_to_adf(markdown: str) -> dict:
    """The subset of Markdown a PRD uses (headings, bullets, checkboxes, quotes, paragraphs) as an Atlassian document."""
    blocks: list[dict] = []
    bullets: list[str] = []
    quotes: list[str] = []

    def flush() -> None:
        if bullets:
            blocks.append({"type": "bulletList", "content": [
                {"type": "listItem", "content": [_paragraph(item)]} for item in bullets]})
            bullets.clear()
        if quotes:
            blocks.append({"type": "blockquote", "content": [_paragraph(" ".join(quotes))]})
            quotes.clear()

    for raw in markdown[:MAX_TEXT].splitlines():
        line = raw.rstrip()
        heading = re.match(r"^(#{1,3})\s+(.*)$", line)
        bullet = re.match(r"^\s*-\s+(?:\[[ xX]\]\s+)?(.*)$", line)
        if heading:
            flush()
            if _plain(heading.group(2)):
                blocks.append({"type": "heading", "attrs": {"level": len(heading.group(1))},
                               "content": [{"type": "text", "text": _plain(heading.group(2))}]})
        elif bullet:
            if quotes:
                flush()
            if _plain(bullet.group(1)):
                bullets.append(_plain(bullet.group(1)))
        elif line.startswith(">"):
            if bullets:
                flush()
            if _plain(line.lstrip("> ")):
                quotes.append(_plain(line.lstrip("> ")))
        elif not line.strip():
            flush()
        else:
            flush()
            blocks.append(_paragraph(_plain(line)) if _plain(line) else _paragraph(" "))
    flush()
    return {"type": "doc", "version": 1, "content": blocks or [_paragraph(" ")]}


def create_issue(token: str, cloud_id: str, site_url: str, project_key: str, issue_type: str,
                 summary: str, markdown: str) -> tuple[str, str]:
    """Create the issue and return (key, browse URL)."""
    body = {"fields": {
        "project": {"key": project_key}, "summary": " ".join(summary.split())[:MAX_SUMMARY],
        "issuetype": {"name": issue_type}, "description": markdown_to_adf(markdown)}}
    response = _send("POST", f"{GATEWAY}/{cloud_id}/rest/api/3/issue", json=body,
                     headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})
    if response.status_code == 401:
        raise ReconnectNeeded("Jira no longer accepts this connection. Connect Jira again.")
    if response.status_code == 403:
        raise JiraError("The connected Atlassian account cannot create issues in this project")
    if response.status_code >= 400:
        raise JiraError(f"Jira refused the issue: {_messages(response)}")
    key = response.json().get("key")
    if not key:
        raise JiraError("Jira answered without an issue key")
    return key, f"{site_url.rstrip('/')}/browse/{key}"
