"""Each workspace's own Notion connection: sign in with Notion, choose the parent page, send PRDs and the executive
report, disconnect. It works like the Jira connection in integrations.py.

Only an owner or PM may change the connection; every member can see its state and send through it. The token is
encrypted in the database and never leaves the server. Notion tokens do not expire, so there is nothing to refresh.
"""

import logging
import secrets
from typing import Literal
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from ai_pipeline import executive
from app.api.common import MANAGER_ROLES, require_campaign_role, require_manager
from app.api.executive import build_report
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import user_tx
from app.integrations import notion, secrets as vault

logger = logging.getLogger("synapsed.notion")

router = APIRouter(prefix="/api/v1", tags=["notion"])

Status = Literal["not_connected", "needs_page", "connected", "reconnect"]
STATE_KIND = "notion"  # a Jira sign-in link is not accepted here, and the other way round


class NotionConnectionOut(BaseModel):
    available: bool  # the server has the Notion integration configured
    status: Status
    can_manage: bool  # the caller is an owner or PM
    workspace_name: str | None
    page_title: str | None


class NotionConnectIn(BaseModel):
    origin: str = Field(max_length=200)  # the app's address; the Notion sign-in returns here


class NotionConnectOut(BaseModel):
    url: str


class NotionPageOut(BaseModel):
    id: str
    title: str
    url: str


class NotionTargetIn(BaseModel):
    page_id: str = Field(min_length=10, max_length=100)


class NotionPageCreatedOut(BaseModel):
    url: str


def connection_out(conn, workspace_id: UUID, role: str) -> dict:
    """The connection's state for the integrations list. Never includes the token."""
    row = conn.execute("select status, workspace_name, parent_page_title from notion_connections where workspace_id = %s", (workspace_id,)).fetchone()
    return {"available": notion.available(get_settings()), "status": row["status"] if row else "not_connected", "can_manage": role in ("owner", "pm"),
            "workspace_name": row["workspace_name"] if row else None, "page_title": row["parent_page_title"] if row else None}


def _manager(conn, workspace_id: UUID, user_id: UUID) -> None:
    require_manager(conn, workspace_id, user_id, "change the Notion connection")


def _key() -> str:
    key = get_settings().integrations_secret_key
    if not key:
        raise HTTPException(503, "Notion is not set up on this server")
    return key


def _row(user_id: UUID, workspace_id: UUID) -> dict:
    with user_tx(user_id) as conn:
        row = conn.execute("select * from notion_connections where workspace_id = %s", (workspace_id,)).fetchone()
    if row is None:
        raise HTTPException(409, "Connect Notion in Settings first")
    if row["status"] == "reconnect":
        raise HTTPException(409, "Reconnect Notion in Settings")
    return row


def mark_reconnect(user_id: UUID, workspace_id: UUID) -> None:
    with user_tx(user_id) as conn:
        conn.execute("update notion_connections set status = 'reconnect', updated_at = now() where workspace_id = %s", (workspace_id,))


def _with_token(user_id: UUID, workspace_id: UUID, call, need_page: bool = False):
    """Run a Notion call with the workspace's token; a lost grant becomes a 409 (and 'reconnect'), anything else a 502."""
    row = _row(user_id, workspace_id)
    if need_page and row["status"] != "connected":
        raise HTTPException(409, "Choose a Notion page in Settings first")
    try:
        return call(row, vault.decrypt(_key(), row["access_token"]))
    except notion.ReconnectNeeded as exc:
        mark_reconnect(user_id, workspace_id)
        raise HTTPException(409, "Reconnect Notion in Settings") from exc
    except notion.NotionError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.post("/workspaces/{workspace_id}/integrations/notion/connect", response_model=NotionConnectOut)
def connect(workspace_id: UUID, body: NotionConnectIn, user: AuthUser = Depends(current_user)):
    """The Notion page to send the browser to. It comes back through /integrations/notion/callback."""
    settings = get_settings()
    if not notion.available(settings):
        raise HTTPException(503, "Notion is not set up on this server")
    origin = body.origin.strip().rstrip("/")
    if origin not in settings.cors_origins:
        raise HTTPException(422, "That address is not one this server is set up for")
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    state = vault.sign_state(settings.integrations_secret_key, {"p": STATE_KIND, "w": str(workspace_id), "u": str(user.id), "o": origin, "n": secrets.token_hex(8)})
    return {"url": notion.authorize_url(settings, state)}


def _back(origin: str, result: str, workspace_id: str | None = None) -> RedirectResponse:
    query = {"notion": result, **({"workspace": workspace_id} if workspace_id else {})}
    return RedirectResponse(f"{origin}/settings?{urlencode(query)}", status_code=303)


@router.get("/integrations/notion/callback", include_in_schema=False)
def callback(state: str = "", code: str = "", error: str = ""):
    """Where Notion sends the browser back. It carries no sign-in token, so the signed state says who started it."""
    settings = get_settings()
    try:
        info = vault.verify_state(settings.integrations_secret_key, state) if settings.integrations_secret_key else None
        if info is None or info.get("p") != STATE_KIND or info.get("o") not in settings.cors_origins:
            raise vault.SecretsError("The sign-in link is not valid")
        workspace_id, user_id, origin = UUID(info["w"]), UUID(info["u"]), info["o"]
    except (vault.SecretsError, KeyError, ValueError):
        return JSONResponse({"detail": "This sign-in link is invalid or has expired. Start again from Settings."}, status_code=400)
    if error or not code:
        return _back(origin, "cancelled", info["w"])
    try:
        tokens = notion.exchange_code(settings, code)
        with user_tx(user_id) as conn:
            _manager(conn, workspace_id, user_id)
            previous = conn.execute("select * from notion_connections where workspace_id = %s for update", (workspace_id,)).fetchone()
            # Connecting the same Notion workspace again keeps the chosen page; a different one starts over.
            keep = bool(previous and previous["parent_page_id"] and previous["notion_workspace_id"] == tokens["workspace_id"])
            conn.execute(
                "insert into notion_connections (workspace_id, notion_workspace_id, workspace_name, bot_id, parent_page_id, parent_page_title, access_token, status, connected_by) "
                "values (%s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "on conflict (workspace_id) do update set notion_workspace_id = excluded.notion_workspace_id, workspace_name = excluded.workspace_name, "
                "bot_id = excluded.bot_id, parent_page_id = excluded.parent_page_id, parent_page_title = excluded.parent_page_title, "
                "access_token = excluded.access_token, status = excluded.status, connected_by = excluded.connected_by, updated_at = now()",
                (workspace_id, tokens["workspace_id"], tokens["workspace_name"], tokens["bot_id"],
                 previous["parent_page_id"] if keep else None, previous["parent_page_title"] if keep else None,
                 vault.encrypt(settings.integrations_secret_key, tokens["access_token"]), "connected" if keep else "needs_page", user_id))
        return _back(origin, "connected", info["w"])
    except HTTPException:
        return _back(origin, "forbidden", info["w"])
    except notion.NotionError as exc:
        logger.warning("Notion sign-in failed: %s", exc)
        return _back(origin, "error", info["w"])


@router.get("/workspaces/{workspace_id}/integrations/notion/pages", response_model=list[NotionPageOut])
def pages(workspace_id: UUID, q: str = "", user: AuthUser = Depends(current_user)):
    """The pages the person shared with Synapsed on Notion, to choose the parent page from."""
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    return _with_token(user.id, workspace_id, lambda row, token: notion.search_pages(token, q))


@router.put("/workspaces/{workspace_id}/integrations/notion/target", response_model=NotionConnectionOut)
def set_target(workspace_id: UUID, body: NotionTargetIn, user: AuthUser = Depends(current_user)):
    """Choose the page new pages go under. Notion is asked about it first, so a page it cannot see is refused."""
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
    page = _with_token(user.id, workspace_id, lambda row, token: notion.get_page(token, body.page_id))
    with user_tx(user.id) as conn:
        conn.execute("update notion_connections set parent_page_id = %s, parent_page_title = %s, status = 'connected', updated_at = now() where workspace_id = %s",
                     (page["id"], page["title"], workspace_id))
        role = conn.execute("select role from workspace_members where workspace_id = %s and user_id = %s", (workspace_id, user.id)).fetchone()["role"]
        return connection_out(conn, workspace_id, role)


@router.delete("/workspaces/{workspace_id}/integrations/notion", status_code=204)
def disconnect(workspace_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Forget the connection and its token. The access itself is removed under My connections in Notion's settings."""
    with user_tx(user.id) as conn:
        _manager(conn, workspace_id, user.id)
        conn.execute("delete from notion_connections where workspace_id = %s", (workspace_id,))


def _create(user_id: UUID, workspace_id: UUID, title: str, markdown: str) -> str:
    return _with_token(user_id, workspace_id, lambda row, token: notion.create_page(token, row["parent_page_id"], title, markdown)[1], need_page=True)


@router.post("/prds/{prd_id}/notion", response_model=NotionPageCreatedOut)
def prd_to_notion(prd_id: UUID, user: AuthUser = Depends(current_user)):
    """Create a Notion page from the PRD in the workspace's own Notion. A PRD is sent once; the page link is kept."""
    from app.api.prds import get_prd_row  # here, not at the top: prds imports integrations, which lists this connection

    row = get_prd_row(user.id, prd_id)
    if row["notion_url"]:
        raise HTTPException(409, "This PRD was already sent to Notion")
    with user_tx(user.id) as conn:
        workspace_id = conn.execute(
            "select c.workspace_id from roadmap_items r join campaigns c on c.id = r.campaign_id where r.id = %s", (row["roadmap_item_id"],)).fetchone()["workspace_id"]
        require_manager(conn, workspace_id, user.id, "send a PRD to Notion")
    url = _create(user.id, workspace_id, row["content"]["prd"]["title"], row["markdown"])
    with user_tx(user.id) as conn:
        conn.execute("update prds set notion_url = %s where id = %s", (url, prd_id))
    return {"url": url}


@router.post("/campaigns/{campaign_id}/executive-report/notion", response_model=NotionPageCreatedOut)
def report_to_notion(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """Create a Notion page from the executive report as it is now. It can be sent again; each send is a new page."""
    require_campaign_role(user.id, campaign_id, MANAGER_ROLES, "send the report to Notion")
    with user_tx(user.id) as conn:
        workspace_id = conn.execute("select workspace_id from campaigns where id = %s", (campaign_id,)).fetchone()["workspace_id"]
    report = build_report(user.id, campaign_id)
    url = _create(user.id, workspace_id, f"{report['campaign']}: executive report", executive.markdown(report))
    return {"url": url}
