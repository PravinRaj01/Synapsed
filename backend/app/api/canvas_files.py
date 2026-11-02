"""Hand a workflow or dashboard to someone else as a file, and open one that someone handed you.

Export is open to every member (it only reads). Import creates a new canvas, so it is for owners and PMs, like any
other save. The file is plain JSON; see app/canvas_transfer.py for the format and for how ids are matched by label.
"""

import json
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from app.api.canvas_versions import save_version
from app.api.canvases import COLUMNS, CanvasOut, _document, ensure_room, free_name
from app.api.common import require_campaign_manager
from app.canvas_transfer import (FORMAT_VERSION, KIND_OF_FORMAT, MAX_FILE_BYTES, RESOURCES, SEGMENTS, THEMES, Matcher, Notes,
                                 export_file, rewrite)
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx

router = APIRouter(prefix="/api/v1", tags=["canvas files"])


class ExportFile(BaseModel):
    format: str
    format_version: int
    app: str
    exported_at: str
    name: str
    doc: dict[str, Any]
    refs: dict[str, dict[str, str]]


class ImportIn(BaseModel):
    file: dict[str, Any]
    name: str | None = Field(None, max_length=80)  # defaults to the name in the file
    file_name: str | None = Field(None, max_length=120)  # only for the version's label


class ImportOut(BaseModel):
    canvas: CanvasOut
    matched: int  # themes, segments and sources found in this campaign by their label
    total: int  # the ones the file names
    dropped: list[str]  # what could not be matched, or had to change because of it, in words


def labels_of(conn, campaign_id: UUID) -> dict[str, dict[str, str]]:
    """The campaign's themes, segments and sources as {kind: {id: label}}."""
    def one(sql: str) -> dict[str, str]:
        return {r["id"]: r["label"] for r in conn.execute(sql, (campaign_id,)).fetchall()}

    return {
        THEMES: one("select id::text as id, label from themes where campaign_id = %s"),
        SEGMENTS: one("select id::text as id, name as label from segments where campaign_id = %s"),
        RESOURCES: one("select id::text as id, title as label from resources where campaign_id = %s"),
    }


@router.get("/canvases/{canvas_id}/export", response_model=ExportFile)
def export_canvas(canvas_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        canvas = conn.execute("select campaign_id, kind, name, doc from canvases where id = %s", (canvas_id,)).fetchone()
        if canvas is None:
            raise HTTPException(404, "Canvas not found")
        labels = labels_of(conn, canvas["campaign_id"])
    stamp = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    return export_file(canvas["kind"], canvas["name"], canvas["doc"], labels, stamp)


def _read_file(raw: dict) -> tuple[str, dict, dict[str, dict[str, str]]]:
    """(kind, document, refs) from a file's contents, or 422 saying what is wrong with it."""
    if len(json.dumps(raw)) > MAX_FILE_BYTES:
        raise HTTPException(422, f"This file is too large (the limit is {MAX_FILE_BYTES // 1024} KB).")
    kind = KIND_OF_FORMAT.get(raw.get("format"))
    if kind is None:
        raise HTTPException(422, "This is not a Synapsed workflow or dashboard file.")
    version = raw.get("format_version")
    if not isinstance(version, int) or version < 1:
        raise HTTPException(422, "This file does not say which version of the format it uses.")
    if version > FORMAT_VERSION:
        raise HTTPException(422, "This file was made by a newer version of Synapsed than this one can read.")
    if not isinstance(raw.get("doc"), dict):
        raise HTTPException(422, "This file has no document in it.")
    refs: dict[str, dict[str, str]] = {THEMES: {}, SEGMENTS: {}, RESOURCES: {}}
    given = raw.get("refs")
    if isinstance(given, dict):
        for ref_kind in refs:
            if isinstance(given.get(ref_kind), dict):
                refs[ref_kind] = {str(k): str(v) for k, v in given[ref_kind].items()}
    return kind, raw["doc"], refs


@router.post("/campaigns/{campaign_id}/canvases/import", status_code=201, response_model=ImportOut)
def import_canvas(campaign_id: UUID, body: ImportIn, user: AuthUser = Depends(current_user)):
    """Add the file's workflow or dashboard to this campaign as a new canvas, with whatever matched and a list of what did not."""
    kind, raw_doc, refs = _read_file(body.file)
    doc = _document(kind, raw_doc)
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, f"import a {kind}")
        ensure_room(conn, campaign_id, kind)
        matcher, notes = Matcher(refs, labels_of(conn, campaign_id)), Notes()
        mapped = _document(kind, rewrite(kind, doc, matcher, notes))
        name = free_name(conn, campaign_id, kind, (body.name or str(body.file.get("name") or "")).strip() or "Imported")
        try:
            canvas = conn.execute(
                f"insert into canvases (campaign_id, kind, name, doc, updated_by) values (%s, %s, %s, %s, %s) returning {COLUMNS}",
                (campaign_id, kind, name, Jsonb(mapped), user.id),
            ).fetchone()
        except psycopg.errors.UniqueViolation as exc:  # two imports at the same moment picked the same free name
            raise HTTPException(409, "Another canvas took that name a moment ago. Try again.") from exc
        save_version(conn, canvas["id"], campaign_id, canvas["doc"], f"Imported from {body.file_name or name}"[:80], user.id)
    return {"canvas": canvas, "matched": matcher.matched, "total": matcher.total, "dropped": notes.messages()}
