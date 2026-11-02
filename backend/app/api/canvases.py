"""Saved canvases: Laboratory workflows and Insights dashboards, kept per campaign.

Every member of the workspace can open them; owners and PMs can create, change and delete them, like the other
things a team shares (segments, the roadmap). Saving checks a version number, so two people editing at once find out
instead of one quietly overwriting the other.
"""

import logging
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator

from app.api.common import require_campaign, require_campaign_manager
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx
from app.models.canvas_docs import BadDocument, DashboardDoc, WorkflowDoc, validated

logger = logging.getLogger("synapsed.canvases")

router = APIRouter(prefix="/api/v1", tags=["canvases"])

Kind = Literal["workflow", "dashboard"]
MAX_PER_KIND = 20
KIND_NAME = {"workflow": "workflows", "dashboard": "dashboards"}


def _tidy(name: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise ValueError("a name is required")
    return name


class CanvasSummary(BaseModel):
    id: UUID
    campaign_id: UUID
    kind: Kind
    name: str
    version: int
    updated_by: UUID | None
    updated_at: datetime
    created_at: datetime


class CanvasOut(CanvasSummary):
    # Typed as the two document shapes so the generated front-end types describe them; it is one or the other, by `kind`.
    doc: WorkflowDoc | DashboardDoc


class CanvasIn(BaseModel):
    kind: Kind
    name: str = Field(min_length=1, max_length=80)
    doc: dict[str, Any]

    @field_validator("name")
    @classmethod
    def tidy(cls, value: str) -> str:
        return _tidy(value)


class CanvasPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    doc: dict[str, Any]
    version: int = Field(ge=1)  # the version this edit started from

    @field_validator("name")
    @classmethod
    def tidy(cls, value: str | None) -> str | None:
        return _tidy(value) if value is not None else None


class CanvasConflict(BaseModel):
    detail: str
    current_version: int
    updated_at: datetime
    updated_by: UUID | None


COLUMNS = "id, campaign_id, kind, name, doc, version, updated_by, updated_at, created_at"
SUMMARY = "id, campaign_id, kind, name, version, updated_by, updated_at, created_at"


def _document(kind: str, raw: dict) -> dict:
    try:
        return validated(kind, raw)
    except BadDocument as exc:
        raise HTTPException(422, str(exc)) from exc


def ensure_room(conn, campaign_id: UUID, kind: str) -> None:
    """409 when the campaign already keeps the most canvases of this kind it may."""
    if conn.execute("select count(*) as n from canvases where campaign_id = %s and kind = %s", (campaign_id, kind)).fetchone()["n"] >= MAX_PER_KIND:
        raise HTTPException(409, f"A campaign can keep at most {MAX_PER_KIND} {KIND_NAME[kind]}. Delete one first.")


def free_name(conn, campaign_id: UUID, kind: str, wanted: str) -> str:
    """`wanted`, or `wanted (2)`, `wanted (3)`... when the campaign already has a canvas of this kind with that name. At most 80 characters."""
    taken = {r["name"] for r in conn.execute("select name from canvases where campaign_id = %s and kind = %s", (campaign_id, kind)).fetchall()}
    wanted = _tidy(wanted)[:80]
    if wanted not in taken:
        return wanted
    n = 2
    while True:
        suffix = f" ({n})"
        candidate = wanted[: 80 - len(suffix)].rstrip() + suffix
        if candidate not in taken:
            return candidate
        n += 1


@router.get("/campaigns/{campaign_id}/canvases", response_model=list[CanvasSummary])
def list_canvases(campaign_id: UUID, kind: Kind | None = None, user: AuthUser = Depends(current_user)):
    """The campaign's saved canvases without their documents, newest change first."""
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        return conn.execute(
            f"select {SUMMARY} from canvases where campaign_id = %s and (%s::text is null or kind = %s) order by updated_at desc",
            (campaign_id, kind, kind),
        ).fetchall()


@router.post("/campaigns/{campaign_id}/canvases", status_code=201, response_model=CanvasOut)
def create_canvas(campaign_id: UUID, body: CanvasIn, user: AuthUser = Depends(current_user)):
    doc = _document(body.kind, body.doc)
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, f"save {KIND_NAME[body.kind]}")
        ensure_room(conn, campaign_id, body.kind)
        try:
            return conn.execute(
                f"insert into canvases (campaign_id, kind, name, doc, updated_by) values (%s, %s, %s, %s, %s) returning {COLUMNS}",
                (campaign_id, body.kind, body.name, Jsonb(doc), user.id),
            ).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise HTTPException(409, f"This campaign already has a {body.kind} called “{body.name}”.") from exc


@router.get("/canvases/{canvas_id}", response_model=CanvasOut)
def get_canvas(canvas_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        row = conn.execute(f"select {COLUMNS} from canvases where id = %s", (canvas_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Canvas not found")
    return row


@router.put("/canvases/{canvas_id}", response_model=CanvasOut, responses={409: {"model": CanvasConflict}})
def save_canvas(canvas_id: UUID, body: CanvasPatch, user: AuthUser = Depends(current_user)):
    """Save a new version of the document, if nobody has saved one since `version`. Otherwise 409, with the current version."""
    with user_tx(user.id) as conn:
        current = conn.execute("select campaign_id, kind, name from canvases where id = %s", (canvas_id,)).fetchone()
        if current is None:
            raise HTTPException(404, "Canvas not found")
        require_campaign_manager(conn, current["campaign_id"], user.id, f"change a saved {current['kind']}")
        doc = _document(current["kind"], body.doc)
        try:
            row = conn.execute(
                f"""update canvases set doc = %s, name = coalesce(%s, name), version = version + 1, updated_by = %s, updated_at = now()
                    where id = %s and version = %s returning {COLUMNS}""",
                (Jsonb(doc), body.name, user.id, canvas_id, body.version),
            ).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise HTTPException(409, f"This campaign already has a {current['kind']} called “{body.name}”.") from exc
        if row is not None:
            return row
        latest = conn.execute("select version, updated_at, updated_by from canvases where id = %s", (canvas_id,)).fetchone()
    return JSONResponse(
        status_code=409,
        content={"detail": "Someone else saved this since you opened it.", "current_version": latest["version"],
                 "updated_at": latest["updated_at"].isoformat(), "updated_by": str(latest["updated_by"]) if latest["updated_by"] else None},
    )


@router.delete("/canvases/{canvas_id}", status_code=204)
def delete_canvas(canvas_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        current = conn.execute("select campaign_id, kind from canvases where id = %s", (canvas_id,)).fetchone()
        if current is None:
            raise HTTPException(404, "Canvas not found")
        require_campaign_manager(conn, current["campaign_id"], user.id, f"delete a saved {current['kind']}")
        conn.execute("delete from canvases where id = %s", (canvas_id,))
