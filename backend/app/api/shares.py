"""Read-only share links for the executive report and the Insights Studio dashboard.

A link holds a frozen copy of one of them (schema.sql, sections 23 and 25). The token is shown once and only its hash is kept,
so a leaked database does not leak working links. A visitor has no account: the public route reads the copy through
open_share_link(), which checks the hash, the expiry and revocation, and never touches the live tables.
"""

import hashlib
import json
import secrets
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from ai_pipeline import charts
from app.api.common import require_campaign_manager
from app.api.executive import ExecutiveReportOut, build_report
from app.api.insights import ChartResultOut, OpportunityMatrixOut, matrix_for
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import get_pool, user_tx
from app.models.canvas_docs import BadDocument, PageScope, TileLayout, validated

router = APIRouter(prefix="/api/v1", tags=["share links"])

DEFAULT_DAYS = 30
MAX_DAYS = 90
MAX_ACTIVE = 20  # live links per campaign, so a page cannot be buried in them


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


Kind = Literal["report", "dashboard"]


class ShareLinkIn(BaseModel):
    days: int = Field(DEFAULT_DAYS, ge=1, le=MAX_DAYS)
    kind: Kind = "report"
    # For a dashboard: the document being looked at, and each chart's spec as it is shown (the page filters and any click
    # filter folded in; null when nothing matches). The server runs them, so the numbers in the link are the data's, not the browser's.
    doc: dict[str, Any] | None = None
    specs: dict[str, charts.ChartSpec | None] = Field(default_factory=dict)


class ShareLinkOut(BaseModel):
    id: UUID
    kind: Kind
    created_at: datetime
    expires_at: datetime
    revoked_at: datetime | None
    last_opened_at: datetime | None
    active: bool


class ShareLinkCreatedOut(ShareLinkOut):
    url: str  # the only time the token is available


class SharedTileOut(BaseModel):
    id: str
    kind: Literal["chart", "matrix"]  # forecast tiles are not shared: they are written on demand
    title: str | None
    prompt: str | None
    layout: TileLayout
    spec: charts.ChartSpec | None = None
    result: ChartResultOut | None = None  # None when no data matched the filters
    matrix: OpportunityMatrixOut | None = None


class SharedDashboardOut(BaseModel):
    campaign: str
    generated_at: datetime
    page: PageScope
    tiles: list[SharedTileOut]
    left_out: int  # tiles that are not shared (forecasts)


class SharedReportOut(BaseModel):
    kind: Kind
    report: ExecutiveReportOut | None = None
    dashboard: SharedDashboardOut | None = None
    shared_by: str | None
    shared_at: datetime
    expires_at: datetime


LIST_SQL = """select id, kind, created_at, expires_at, revoked_at, last_opened_at,
                     (revoked_at is null and expires_at > now()) as active
              from share_links where campaign_id = %s and (%s::text is null or kind = %s)"""


def build_dashboard(user_id: UUID, campaign_id: UUID, doc: dict, specs: dict[str, charts.ChartSpec | None]) -> dict:
    """The dashboard as it is shown: each chart run on the server from the spec the person was looking at."""
    try:
        valid = validated("dashboard", doc)
    except BadDocument as exc:
        raise HTTPException(422, str(exc)) from exc
    tiles: list[dict] = []
    left_out = 0
    with user_tx(user_id) as conn:
        name = conn.execute("select name from campaigns where id = %s", (campaign_id,)).fetchone()["name"]
        matrix = None
        for tile in valid["tiles"]:
            shown = {"id": tile["id"], "kind": tile["kind"], "title": tile["title"], "prompt": tile["prompt"], "layout": tile["layout"]}
            if tile["kind"] == "forecast":
                left_out += 1
            elif tile["kind"] == "matrix":
                matrix = matrix or matrix_for(conn, campaign_id)
                tiles.append({**shown, "matrix": matrix})
            else:
                spec = specs[tile["id"]] if tile["id"] in specs else charts.ChartSpec.model_validate(tile["spec"])
                tiles.append({**shown, "spec": spec.model_dump() if spec else None, "result": charts.run_chart(conn, campaign_id, spec) if spec else None})
    return SharedDashboardOut.model_validate(
        {"campaign": name, "generated_at": datetime.now(timezone.utc), "page": valid["page"], "tiles": tiles, "left_out": left_out}).model_dump(mode="json")


@router.post("/campaigns/{campaign_id}/share-links", response_model=ShareLinkCreatedOut, status_code=201)
def create_share_link(campaign_id: UUID, body: ShareLinkIn | None = None, user: AuthUser = Depends(current_user)):
    """Freeze the report or the Studio dashboard as it is now behind a new link. Owner or product manager only."""
    body = body or ShareLinkIn()
    if body.kind == "dashboard" and body.doc is None:
        raise HTTPException(422, "A dashboard link needs the dashboard to share")
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, f"share this {'dashboard' if body.kind == 'dashboard' else 'report'}")
        live = conn.execute("select count(*) as n from share_links where campaign_id = %s and revoked_at is null and expires_at > now()", (campaign_id,)).fetchone()["n"]
    if live >= MAX_ACTIVE:
        raise HTTPException(409, f"This campaign already has {MAX_ACTIVE} active links. Revoke one first.")
    if body.kind == "dashboard":
        snapshot = build_dashboard(user.id, campaign_id, body.doc, body.specs)
    else:
        snapshot = ExecutiveReportOut.model_validate(build_report(user.id, campaign_id)).model_dump(mode="json")
    token = secrets.token_urlsafe(32)
    with user_tx(user.id) as conn:
        row = conn.execute(
            """insert into share_links (campaign_id, created_by, kind, token_hash, snapshot, expires_at)
               values (%s, %s, %s, %s, %s::jsonb, now() + make_interval(days => %s))
               returning id, kind, created_at, expires_at, revoked_at, last_opened_at, true as active""",
            (campaign_id, user.id, body.kind, hash_token(token), json.dumps(snapshot), body.days)).fetchone()
    return {**row, "url": f"{get_settings().public_web_url.rstrip('/')}/shared/{token}"}


@router.get("/campaigns/{campaign_id}/share-links", response_model=list[ShareLinkOut])
def list_share_links(campaign_id: UUID, kind: Kind | None = None, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, "see the share links")
        return conn.execute(LIST_SQL + " order by created_at desc limit 50", (campaign_id, kind, kind)).fetchall()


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
    return {row["kind"]: row["snapshot"], "kind": row["kind"], "shared_by": row["shared_by"], "shared_at": row["created_at"], "expires_at": row["expires_at"]}
