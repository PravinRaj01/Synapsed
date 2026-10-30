"""Each workspace's own Jira connection: sign in with Atlassian, choose a site and project, send PRDs, disconnect.

Only an owner or PM may change the connection; every member can see its state and send PRDs through it. Tokens are
encrypted in the database and never leave the server.
"""

import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from app.api.common import require_manager
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import user_tx
from app.api.notion_integration import NotionConnectionOut, connection_out as notion_connection
from app.integrations import jira, secrets as vault

logger = logging.getLogger("synapsed.integrations")

router = APIRouter(prefix="/api/v1", tags=["integrations"])

REFRESH_MARGIN = timedelta(seconds=60)
Status = Literal["not_connected", "needs_site", "needs_project", "connected", "reconnect"]


class JiraConnectionOut(BaseModel):
    available: bool  # the server has the Atlassian app configured
    status: Status
    can_manage: bool  # the caller is an owner or PM
    site_name: str | None
    site_url: str | None
    project_key: str | None
    project_name: str | None
    issue_type: str | None


class WorkspaceIntegrationsOut(BaseModel):
    jira: JiraConnectionOut
    notion: NotionConnectionOut


class ConnectIn(BaseModel):
    origin: str = Field(max_length=200)  # the app's address; the Atlassian sign-in returns here


class ConnectOut(BaseModel):
    url: str


class SiteOut(BaseModel):
    id: str
    name: str
    url: str


class SiteIn(BaseModel):
    cloud_id: str = Field(min_length=1, max_length=100)


class ProjectOut(BaseModel):
    key: str
    name: str


class IssueTypeOut(BaseModel):
    id: str
    name: str


class TargetIn(BaseModel):
    project_key: str = Field(min_length=1, max_length=50)
    issue_type: str = Field(min_length=1, max_length=100)


def _role(conn, workspace_id: UUID, user_id: UUID) -> str:
    row = conn.execute("select role from workspace_members where workspace_id = %s and user_id = %s", (workspace_id, user_id)).fetchone()
    if row is None:
        raise HTTPException(404, "Workspace not found")
    return row["role"]


def _manager(conn, workspace_id: UUID, user_id: UUID) -> None:
    require_manager(conn, workspace_id, user_id, "change the Jira connection")


def _out(row: dict | None, role: str) -> dict:
    return {
        "available": jira.available(get_settings()), "status": row["status"] if row else "not_connected",
        "can_manage": role in ("owner", "pm"),
        **{k: (row[k] if row else None) for k in ("site_name", "site_url", "project_key", "project_name", "issue_type")}}


def _fetch(conn, workspace_id: UUID, lock: bool = False) -> dict | None:
    return conn.execute(f"select * from jira_connections where workspace_id = %s{' for update' if lock else ''}", (workspace_id,)).fetchone()


def _key() -> str:
    key = get_settings().integrations_secret_key
    if not key:
        raise HTTPException(503, "Jira is not set up on this server")
    return key


def fresh_token(user_id: UUID, workspace_id: UUID) -> tuple[dict, str]:
    """The workspace's connection row and a usable access token.

    The row is locked (select ... for update) while a token is refreshed, so two requests never spend the same
    rotating refresh token: the second waits, then finds the new one stored. If Atlassian no longer honours the
    grant the row is marked "reconnect".
    """
    settings, key = get_settings(), _key()
    lost = False
    with user_tx(user_id) as conn:
        row = _fetch(conn, workspace_id, lock=True)
        if row is None:
            raise HTTPException(409, "Connect Jira in Settings first")
        if row["status"] == "reconnect":
            raise HTTPException(409, "Reconnect Jira in Settings")
        if row["expires_at"] - datetime.now(timezone.utc) > REFRESH_MARGIN:
            return row, vault.decrypt(key, row["access_token"])
        try:
            tokens = jira.refresh(settings, vault.decrypt(key, row["refresh_token"]))
        except jira.ReconnectNeeded:
            lost = True
            conn.execute("update jira_connections set status = 'reconnect', updated_at = now() where workspace_id = %s", (workspace_id,))
        except jira.JiraError as exc:
            raise HTTPException(502, str(exc)) from exc
        else:
            conn.execute(
                "update jira_connections set access_token = %s, refresh_token = %s, expires_at = %s, updated_at = now() where workspace_id = %s",
                (vault.encrypt(key, tokens["access_token"]), vault.encrypt(key, tokens["refresh_token"]), tokens["expires_at"], workspace_id))
            return row, tokens["access_token"]
    if lost:
        raise HTTPException(409, "Reconnect Jira in Settings")
    raise AssertionError("unreachable")


def ready_connection(user_id: UUID, workspace_id: UUID) -> tuple[dict, str]:
    """A connection that can create issues (site and project chosen), with a fresh token."""
    row, token = fresh_token(user_id, workspace_id)
    if row["status"] != "connected":
        raise HTTPException(409, "Choose a Jira project in Settings first")
    return row, token


def mark_reconnect(user_id: UUID, workspace_id: UUID) -> None:
    with user_tx(user_id) as conn:
        conn.execute("update jira_connections set status = 'reconnect', updated_at = now() where workspace_id = %s", (workspace_id,))


def _jira_call(user_id: UUID, workspace_id: UUID, call):
    """Run a Jira read with the workspace's token; a lost grant becomes a 409, anything else a 502."""
    row, token = fresh_token(user_id, workspace_id)
    try:
        return call(row, token)
    except jira.ReconnectNeeded as exc:
        mark_reconnect(user_id, workspace_id)
        raise HTTPException(409, "Reconnect Jira in Settings") from exc
    except jira.JiraError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.get("/workspaces/{workspace_id}/integrations", response_model=WorkspaceIntegrationsOut)
def integrations(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        role = _role(conn, workspace_id, user.id)
        return {"jira": _out(_fetch(conn, workspace_id), role), "notion": notion_connection(conn, workspace_id, role)}


@router.post("/workspaces/{workspace_id}/integrations/jira/connect", response_model=ConnectOut)
def connect(workspace_id: UUID, body: ConnectIn, user: AuthUser = Depends(current_user)):
    """The Atlassian page to send the browser to. The page comes back through /integrations/jira/callback."""
    settings = get_settings()
    if not jira.available(settings):
        raise HTTPException(503, "Jira is not set up on this server")
    origin = body.origin.strip().rstrip("/")
    if origin not in settings.cors_origins:
        raise HTTPException(422, "That address is not one this server is set up for")
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    state = vault.sign_state(settings.integrations_secret_key, {"w": str(workspace_id), "u": str(user.id), "o": origin, "n": secrets.token_hex(8)})
    return {"url": jira.authorize_url(settings, state)}


def _back(origin: str, result: str, workspace_id: str | None = None) -> RedirectResponse:
    query = {"jira": result, **({"workspace": workspace_id} if workspace_id else {})}
    return RedirectResponse(f"{origin}/settings?{urlencode(query)}", status_code=303)


@router.get("/integrations/jira/callback", include_in_schema=False)
def callback(state: str = "", code: str = "", error: str = ""):
    """Where Atlassian sends the browser back. It carries no sign-in token, so the signed state says who started it."""
    settings = get_settings()
    try:
        info = vault.verify_state(settings.integrations_secret_key, state) if settings.integrations_secret_key else None
        if info is None or info.get("o") not in settings.cors_origins:
            raise vault.SecretsError("The sign-in link is not valid")
        workspace_id, user_id, origin = UUID(info["w"]), UUID(info["u"]), info["o"]
    except (vault.SecretsError, KeyError, ValueError):
        return JSONResponse({"detail": "This sign-in link is invalid or has expired. Start again from Settings."}, status_code=400)
    if error or not code:
        return _back(origin, "cancelled", info["w"])
    try:
        key = settings.integrations_secret_key
        tokens = jira.exchange_code(settings, code)
        sites = jira.list_sites(tokens["access_token"])
        if not sites:
            return _back(origin, "no-site", info["w"])
        with user_tx(user_id) as conn:
            _manager(conn, workspace_id, user_id)
            previous = _fetch(conn, workspace_id, lock=True)
            site = next((s for s in sites if previous and s["id"] == previous["cloud_id"]), sites[0] if len(sites) == 1 else None)
            keep = bool(previous and site and site["id"] == previous["cloud_id"] and previous["project_key"] and previous["issue_type"])
            status = "connected" if keep else "needs_project" if site else "needs_site"
            conn.execute(
                "insert into jira_connections (workspace_id, cloud_id, site_name, site_url, project_key, project_name, issue_type, "
                "access_token, refresh_token, expires_at, status, connected_by) "
                "values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "on conflict (workspace_id) do update set cloud_id = excluded.cloud_id, site_name = excluded.site_name, "
                "site_url = excluded.site_url, project_key = excluded.project_key, project_name = excluded.project_name, "
                "issue_type = excluded.issue_type, access_token = excluded.access_token, refresh_token = excluded.refresh_token, "
                "expires_at = excluded.expires_at, status = excluded.status, connected_by = excluded.connected_by, updated_at = now()",
                (workspace_id, site["id"] if site else None, site["name"] if site else None, site["url"] if site else None,
                 previous["project_key"] if keep else None, previous["project_name"] if keep else None,
                 previous["issue_type"] if keep else None, vault.encrypt(key, tokens["access_token"]),
                 vault.encrypt(key, tokens["refresh_token"]), tokens["expires_at"], status, user_id))
        return _back(origin, "connected" if status != "needs_site" else "choose-site", info["w"])
    except HTTPException:
        return _back(origin, "forbidden", info["w"])
    except jira.JiraError as exc:
        logger.warning("Atlassian sign-in failed: %s", exc)
        return _back(origin, "error", info["w"])


@router.get("/workspaces/{workspace_id}/integrations/jira/sites", response_model=list[SiteOut])
def sites(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    return _jira_call(user.id, workspace_id, lambda row, token: jira.list_sites(token))


@router.put("/workspaces/{workspace_id}/integrations/jira/site", response_model=JiraConnectionOut)
def choose_site(workspace_id: UUID, body: SiteIn, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    site = next((s for s in _jira_call(user.id, workspace_id, lambda row, token: jira.list_sites(token)) if s["id"] == body.cloud_id), None)
    if site is None:
        raise HTTPException(422, "That Jira site was not part of the sign-in")
    with user_tx(user.id) as conn:
        row = conn.execute(
            "update jira_connections set cloud_id = %s, site_name = %s, site_url = %s, project_key = null, project_name = null, "
            "issue_type = null, status = 'needs_project', updated_at = now() where workspace_id = %s returning *",
            (site["id"], site["name"], site["url"], workspace_id)).fetchone()
        return _out(row, _role(conn, workspace_id, user.id))


def _site_of(row: dict) -> str:
    if not row["cloud_id"]:
        raise HTTPException(409, "Choose a Jira site first")
    return row["cloud_id"]


@router.get("/workspaces/{workspace_id}/integrations/jira/projects", response_model=list[ProjectOut])
def projects(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    return _jira_call(user.id, workspace_id, lambda row, token: jira.list_projects(token, _site_of(row)))


@router.get("/workspaces/{workspace_id}/integrations/jira/projects/{project_key}/issue-types", response_model=list[IssueTypeOut])
def issue_types(workspace_id: UUID, project_key: str, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    return _jira_call(user.id, workspace_id, lambda row, token: jira.get_project(token, _site_of(row), project_key)["issue_types"])


@router.put("/workspaces/{workspace_id}/integrations/jira/target", response_model=JiraConnectionOut)
def set_target(workspace_id: UUID, body: TargetIn, user: AuthUser = Depends(current_user)):
    """Choose where PRDs go. The project and issue type are checked against Jira before they are saved."""
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    project = _jira_call(user.id, workspace_id, lambda row, token: jira.get_project(token, _site_of(row), body.project_key))
    if body.issue_type not in [t["name"] for t in project["issue_types"]]:
        raise HTTPException(422, f"{project['name']} has no issue type called {body.issue_type}")
    with user_tx(user.id) as conn:
        row = conn.execute(
            "update jira_connections set project_key = %s, project_name = %s, issue_type = %s, status = 'connected', "
            "updated_at = now() where workspace_id = %s returning *", (project["key"], project["name"], body.issue_type, workspace_id)).fetchone()
        return _out(row, _role(conn, workspace_id, user.id))


@router.delete("/workspaces/{workspace_id}/integrations/jira", status_code=204)
def disconnect(workspace_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Forget the connection and its tokens. The grant itself is removed in the Atlassian account's connected apps."""
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
        conn.execute("delete from jira_connections where workspace_id = %s", (workspace_id,))
