"""Saved versions of a canvas, and copying one.

Autosave overwrites a canvas as people edit (canvases.py), so it keeps no history. A version is a copy kept on purpose:
the "Save this version" button, the copy taken before "Start again" or a restore, and the first state of an imported
file. Each canvas keeps its latest 20. A save that equals the latest changes nothing, and an automatic copy that equals
any kept version changes nothing either. Owners and PMs write; every
member can read.
"""

import hashlib
import json
from datetime import datetime
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator

from app.api.canvases import COLUMNS, CanvasOut, _document, ensure_room, free_name
from app.api.common import require_campaign_manager
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx
from app.models.canvas_docs import DashboardDoc, WorkflowDoc

router = APIRouter(prefix="/api/v1", tags=["canvas versions"])

KEEP_VERSIONS = 20


class VersionSummary(BaseModel):
    number: int
    label: str
    created_by: UUID | None
    created_at: datetime
    items: int  # tiles on a dashboard, nodes in a workflow


class VersionOut(VersionSummary):
    doc: WorkflowDoc | DashboardDoc


class VersionIn(BaseModel):
    label: str = Field("", max_length=80)
    # A copy the app takes by itself (before Start again, before going back to the standard dashboard): skipped when the
    # canvas already equals any kept version, not only the latest, so going back and forth does not fill the list.
    automatic: bool = False

    @field_validator("label")
    @classmethod
    def tidy(cls, value: str) -> str:
        return " ".join(value.split())


class VersionSaved(BaseModel):
    version: VersionSummary
    created: bool  # false when the document equals the latest version, so nothing was added


class DuplicateIn(BaseModel):
    name: str | None = Field(None, max_length=80)


SUMMARY_SQL = """number, label, created_by, created_at,
                 jsonb_array_length(coalesce(doc->'tiles', doc->'nodes', '[]'::jsonb)) as items"""


def doc_hash(doc: dict) -> str:
    return hashlib.sha256(json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def save_version(conn, canvas_id: UUID, campaign_id: UUID, doc: dict, label: str, user_id: UUID, automatic: bool = False) -> tuple[dict, bool]:
    """Keep `doc` as the canvas's next version unless it equals the latest (or, for an automatic copy, any kept version);
    trim to the latest KEEP_VERSIONS. Returns (summary, created): the matching version when nothing was added."""
    digest = doc_hash(doc)
    if automatic:
        same = conn.execute(f"select {SUMMARY_SQL} from canvas_versions where canvas_id = %s and doc_hash = %s order by number desc limit 1",
                            (canvas_id, digest)).fetchone()
        if same is not None:
            return same, False
    latest = conn.execute(f"select {SUMMARY_SQL}, doc_hash from canvas_versions where canvas_id = %s order by number desc limit 1", (canvas_id,)).fetchone()
    if latest is not None and latest["doc_hash"] == digest:
        return latest, False
    number = (latest["number"] if latest else 0) + 1
    try:
        conn.execute(
            "insert into canvas_versions (canvas_id, campaign_id, number, label, doc, doc_hash, created_by) values (%s, %s, %s, %s, %s, %s, %s)",
            (canvas_id, campaign_id, number, label, Jsonb(doc), digest, user_id),
        )
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "Someone saved a version at the same moment. Try again.") from exc
    conn.execute("delete from canvas_versions where canvas_id = %s and number <= %s", (canvas_id, number - KEEP_VERSIONS))
    return conn.execute(f"select {SUMMARY_SQL} from canvas_versions where canvas_id = %s and number = %s", (canvas_id, number)).fetchone(), True


def _canvas(conn, canvas_id: UUID, lock: bool = False) -> dict:
    row = conn.execute(f"select {COLUMNS} from canvases where id = %s{' for update' if lock else ''}", (canvas_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Canvas not found")
    return row


@router.get("/canvases/{canvas_id}/versions", response_model=list[VersionSummary])
def list_versions(canvas_id: UUID, user: AuthUser = Depends(current_user)):
    """Newest first, without the documents."""
    with user_tx(user.id) as conn:
        _canvas(conn, canvas_id)
        return conn.execute(f"select {SUMMARY_SQL} from canvas_versions where canvas_id = %s order by number desc", (canvas_id,)).fetchall()


@router.get("/canvases/{canvas_id}/versions/{number}", response_model=VersionOut)
def get_version(canvas_id: UUID, number: int, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        _canvas(conn, canvas_id)
        row = conn.execute(f"select {SUMMARY_SQL}, doc from canvas_versions where canvas_id = %s and number = %s", (canvas_id, number)).fetchone()
    if row is None:
        raise HTTPException(404, "Version not found")
    return row


@router.post("/canvases/{canvas_id}/versions", status_code=201, response_model=VersionSaved)
def add_version(canvas_id: UUID, body: VersionIn, response: Response, user: AuthUser = Depends(current_user)):
    """Keep the canvas as it is now. 200 instead of 201 when it equals the latest version, which is returned."""
    with user_tx(user.id) as conn:
        canvas = _canvas(conn, canvas_id)
        require_campaign_manager(conn, canvas["campaign_id"], user.id, f"save a version of a {canvas['kind']}")
        summary, created = save_version(conn, canvas_id, canvas["campaign_id"], canvas["doc"], body.label, user.id, automatic=body.automatic)
    if not created:
        response.status_code = 200
    return {"version": summary, "created": created}


@router.post("/canvases/{canvas_id}/versions/{number}/restore", response_model=CanvasOut)
def restore_version(canvas_id: UUID, number: int, user: AuthUser = Depends(current_user)):
    """Make an earlier version the current document. What is there now is kept first, as "Before restoring vN",
    unless it already equals a kept version."""
    with user_tx(user.id) as conn:
        canvas = _canvas(conn, canvas_id, lock=True)
        require_campaign_manager(conn, canvas["campaign_id"], user.id, f"restore a version of a {canvas['kind']}")
        old = conn.execute("select doc from canvas_versions where canvas_id = %s and number = %s", (canvas_id, number)).fetchone()
        if old is None:
            raise HTTPException(404, "Version not found")
        doc = _document(canvas["kind"], old["doc"])  # the document rules may have moved on since it was saved
        save_version(conn, canvas_id, canvas["campaign_id"], canvas["doc"], f"Before restoring v{number}", user.id, automatic=True)
        return conn.execute(
            f"update canvases set doc = %s, version = version + 1, updated_by = %s, updated_at = now() where id = %s returning {COLUMNS}",
            (Jsonb(doc), user.id, canvas_id),
        ).fetchone()


@router.post("/canvases/{canvas_id}/duplicate", status_code=201, response_model=CanvasOut)
def duplicate_canvas(canvas_id: UUID, body: DuplicateIn, user: AuthUser = Depends(current_user)):
    """A copy under a new name (default "<name> (copy)"), kept as its own canvas from version 1."""
    with user_tx(user.id) as conn:
        canvas = _canvas(conn, canvas_id)
        require_campaign_manager(conn, canvas["campaign_id"], user.id, f"copy a saved {canvas['kind']}")
        ensure_room(conn, canvas["campaign_id"], canvas["kind"])
        name = free_name(conn, canvas["campaign_id"], canvas["kind"], body.name or f"{canvas['name']} (copy)")
        copy = conn.execute(
            f"insert into canvases (campaign_id, kind, name, doc, updated_by) values (%s, %s, %s, %s, %s) returning {COLUMNS}",
            (canvas["campaign_id"], canvas["kind"], name, Jsonb(canvas["doc"]), user.id),
        ).fetchone()
        save_version(conn, copy["id"], canvas["campaign_id"], copy["doc"], f"Copied from {canvas['name']}"[:80], user.id)
        return copy
