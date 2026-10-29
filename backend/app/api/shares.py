"""Read-only share links for the executive report.

A link holds a frozen copy of the report (schema.sql, section 23). The token is shown once and only its hash is kept,
so a leaked database does not leak working links. A visitor has no account: the public route reads the copy through
open_share_link(), which checks the hash, the expiry and revocation, and never touches the live tables.
"""

import hashlib
import json
import secrets
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from app.api.common import require_campaign_manager
from app.api.executive import ExecutiveReportOut, build_report
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import get_pool, user_tx

router = APIRouter(prefix="/api/v1", tags=["share links"])

DEFAULT_DAYS = 30
MAX_DAYS = 90
MAX_ACTIVE = 20  # live links per campaign, so a page cannot be buried in them


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class ShareLinkIn(BaseModel):
    days: int = Field(DEFAULT_DAYS, ge=1, le=MAX_DAYS)


class ShareLinkOut(BaseModel):
    id: UUID
    created_at: datetime
    expires_at: datetime
    revoked_at: datetime | None
    last_opened_at: datetime | None
    active: bool


class ShareLinkCreatedOut(ShareLinkOut):
    url: str  # the only time the token is available


class SharedReportOut(BaseModel):
    report: ExecutiveReportOut
    shared_by: str | None
    shared_at: datetime
    expires_at: datetime


LIST_SQL = """select id, created_at, expires_at, revoked_at, last_opened_at,
                     (revoked_at is null and expires_at > now()) as active
              from share_links where campaign_id = %s"""


@router.post("/campaigns/{campaign_id}/share-links", response_model=ShareLinkCreatedOut, status_code=201)
def create_share_link(campaign_id: UUID, body: ShareLinkIn | None = None, user: AuthUser = Depends(current_user)):
    """Freeze the report as it is now behind a new link. Owner or product manager only."""
    days = (body or ShareLinkIn()).days
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, "share this report")
        live = conn.execute("select count(*) as n from share_links where campaign_id = %s and revoked_at is null and expires_at > now()", (campaign_id,)).fetchone()["n"]
    if live >= MAX_ACTIVE:
        raise HTTPException(409, f"This campaign already has {MAX_ACTIVE} active links. Revoke one first.")
    snapshot = ExecutiveReportOut.model_validate(build_report(user.id, campaign_id)).model_dump(mode="json")
    token = secrets.token_urlsafe(32)
    with user_tx(user.id) as conn:
        row = conn.execute(
            """insert into share_links (campaign_id, created_by, token_hash, snapshot, expires_at)
               values (%s, %s, %s, %s::jsonb, now() + make_interval(days => %s))
               returning id, created_at, expires_at, revoked_at, last_opened_at, true as active""",
            (campaign_id, user.id, hash_token(token), json.dumps(snapshot), days)).fetchone()
    return {**row, "url": f"{get_settings().public_web_url.rstrip('/')}/shared/{token}"}


@router.get("/campaigns/{campaign_id}/share-links", response_model=list[ShareLinkOut])
def list_share_links(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, "see the share links")
        return conn.execute(LIST_SQL + " order by created_at desc limit 50", (campaign_id,)).fetchall()


@router.delete("/campaigns/{campaign_id}/share-links/{link_id}", status_code=204)
def revoke_share_link(campaign_id: UUID, link_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, "revoke a share link")
        found = conn.execute(
            "update share_links set revoked_at = coalesce(revoked_at, now()) where id = %s and campaign_id = %s returning id", (link_id, campaign_id)).fetchone()
    if found is None:
        raise HTTPException(404, "Link not found")


@router.get("/shared/{token}", response_model=SharedReportOut)
def open_shared_report(token: str, response: Response):
    """Public: no sign-in. Unknown, expired and revoked links all look the same (404)."""
    with get_pool().connection() as conn:
        row = conn.execute("select * from open_share_link(%s)", (hash_token(token),)).fetchone()
    if row is None or row["snapshot"] is None:
        raise HTTPException(404, "This link is not valid any more")
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    return {"report": row["snapshot"], "shared_by": row["shared_by"], "shared_at": row["created_at"], "expires_at": row["expires_at"]}
