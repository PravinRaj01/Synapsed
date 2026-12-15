"""Settings → AI models: point a workspace at its own OpenAI-compatible endpoint, or back at the shared models.

Members can see which models the workspace uses; only an owner can change it. The key is stored encrypted and never
sent back: the browser sees its last four characters. Turning the endpoint on, off, or changing its embedding model
starts a re-embed, which the browser moves along by calling /reembed until it is done.
"""

import logging
from datetime import datetime
from typing import Literal
from urllib.parse import urlparse
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from ai_pipeline import own_model, own_model_setup
from ai_pipeline.own_model import SHARED, OwnModel
from app.api.common import OWNER_ROLES, require_role
from app.api.notifications import notify_workspace
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import user_tx
from app.integrations import secrets as vault

logger = logging.getLogger("synapsed.own_model")
router = APIRouter(prefix="/api/v1", tags=["ai-models"])
MODELS_LINK = "/settings/ai-models"
ALL_ROLES = ("owner", "pm", "researcher", "viewer")

ModelName = Field(min_length=1, max_length=200)


class CheckOut(BaseModel):
    key: str
    label: str
    required: bool
    ok: bool
    detail: str


class ModelSettingsIn(BaseModel):
    base_url: str = Field(min_length=9, max_length=300)
    api_key: str | None = Field(None, max_length=500)  # leave out to keep the stored key (same address only)
    chat_model: str = ModelName
    embed_model: str = ModelName
    vision: bool = False
    transcribe_model: str | None = Field(None, max_length=200)


class ModelSettingsOut(BaseModel):
    mode: Literal["shared", "own"]
    base_url: str | None = None
    key_hint: str | None = None  # the key's last four characters
    chat_model: str | None = None
    embed_model: str | None = None
    vision: bool = False
    transcribe_model: str | None = None
    tested_at: datetime | None = None
    test_report: list[CheckOut] = []
    reembed_state: Literal["idle", "running", "failed"] = "idle"
    reembed_done: int = 0
    reembed_total: int = 0
    reembed_error: str | None = None
    reembed_busy: bool = False  # another browser is running the current step: wait before asking again
    can_manage: bool = False


class TestOut(BaseModel):
    passed: bool
    checks: list[CheckOut]


def _key() -> str:
    key = get_settings().integrations_secret_key
    if not key:
        raise HTTPException(503, "Own models are not set up on this server (INTEGRATIONS_SECRET_KEY is missing).")
    return key


def _role(conn, workspace_id: UUID, user_id: UUID) -> str:
    require_role(conn, workspace_id, user_id, ALL_ROLES, "see this")
    return conn.execute("select role from workspace_members where workspace_id = %s and user_id = %s",
                        (workspace_id, user_id)).fetchone()["role"]


def _out(row: dict | None, role: str, busy: bool = False) -> ModelSettingsOut:
    can_manage = role in OWNER_ROLES
    if row is None:
        return ModelSettingsOut(mode="shared", can_manage=can_manage)
    hint = None
    if row["enabled"] and row["api_key"]:
        try:
            hint = vault.decrypt(_key(), row["api_key"])[-4:]
        except vault.SecretsError:
            hint = None
    return ModelSettingsOut(
        mode="own" if row["enabled"] else "shared",
        base_url=row["base_url"] if row["enabled"] else None, key_hint=hint,
        chat_model=row["chat_model"] if row["enabled"] else None, embed_model=row["embed_model"] if row["enabled"] else None,
        vision=row["vision"] and row["enabled"], transcribe_model=row["transcribe_model"] if row["enabled"] else None,
        tested_at=row["tested_at"] if row["enabled"] else None,
        test_report=(row["test_report"] or []) if row["enabled"] else [],
        reembed_state=row["reembed_state"], reembed_done=row["reembed_done"], reembed_total=row["reembed_total"],
        reembed_error=row["reembed_error"], reembed_busy=busy and row["reembed_state"] == "running", can_manage=can_manage,
    )


def _row(conn, workspace_id: UUID) -> dict | None:
    return conn.execute("select * from workspace_models where workspace_id = %s", (workspace_id,)).fetchone()


def _candidate(workspace_id: UUID, body: ModelSettingsIn, stored: dict | None) -> OwnModel:
    """The settings to test, with the stored key when none was typed. A key is only reused for the address it was
    saved for: sending it to a new address would hand it to whoever runs that address."""
    url = own_model.normalize_url(body.base_url)
    key = (body.api_key or "").strip()
    if not key:
        if not stored or not stored["api_key"] or stored["base_url"] != url:
            raise HTTPException(422, "Enter the API key for this address.")
        try:
            key = vault.decrypt(_key(), stored["api_key"])
        except vault.SecretsError as exc:
            raise HTTPException(422, "The stored key could not be read. Enter it again.") from exc
    return OwnModel(str(workspace_id), url, key, body.chat_model.strip(), body.embed_model.strip(), vision=body.vision,
                    transcribe_model=(body.transcribe_model or "").strip() or None,
                    version=(stored["version"] if stored else 0) + 1)


def _start_reembed(conn, workspace_id: UUID, identity: str, embedded_with: str, mixed: bool = False) -> None:
    """Start re-embedding when the vectors were made by a different model than the one now in use.

    `mixed`: an earlier re-embed stopped part way, so some vectors already come from another model and all are redone.
    """
    if identity == embedded_with and not mixed:
        conn.execute("update workspace_models set reembed_state = 'idle', reembed_cursor = null where workspace_id = %s", (workspace_id,))
        return
    total = own_model_setup.count_vectors(conn, workspace_id)
    if total == 0:  # nothing stored yet: the new model simply makes every vector from now on
        conn.execute("update workspace_models set embedded_with = %s, reembed_state = 'idle', reembed_cursor = null, "
                     "reembed_done = 0, reembed_total = 0 where workspace_id = %s", (identity, workspace_id))
        return
    conn.execute("update workspace_models set reembed_state = 'running', reembed_cursor = null, reembed_done = 0, "
                 "reembed_total = %s, reembed_error = null where workspace_id = %s", (total, workspace_id))


@router.get("/workspaces/{workspace_id}/models", response_model=ModelSettingsOut)
def get_models(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    """Which models the workspace uses, and how far a re-embed has got."""
    with user_tx(user.id) as conn:
        role = _role(conn, workspace_id, user.id)
        return _out(_row(conn, workspace_id), role)


@router.post("/workspaces/{workspace_id}/models/test", response_model=TestOut)
def test_models(workspace_id: UUID, body: ModelSettingsIn, user: AuthUser = Depends(current_user)):
    """Try the endpoint with a few small calls. Saves nothing."""
    with user_tx(user.id) as conn:
        require_role(conn, workspace_id, user.id, OWNER_ROLES, "change the workspace's AI models")
        stored = _row(conn, workspace_id)
    _, checks = own_model_setup.run_checks(_candidate(workspace_id, body, stored))
    return TestOut(passed=own_model_setup.passed(checks), checks=[c.as_dict() for c in checks])


@router.put("/workspaces/{workspace_id}/models", response_model=ModelSettingsOut)
def use_own_models(workspace_id: UUID, body: ModelSettingsIn, user: AuthUser = Depends(current_user)):
    """Test the endpoint again (the browser's word is not enough), then use it for everything in the workspace."""
    with user_tx(user.id) as conn:
        require_role(conn, workspace_id, user.id, OWNER_ROLES, "change the workspace's AI models")
        stored = _row(conn, workspace_id)
    if stored and stored["reembed_state"] == "running":
        raise HTTPException(409, "Wait for the re-embed to finish before changing the models again.")
    model, checks = own_model_setup.run_checks(_candidate(workspace_id, body, stored))
    if not own_model_setup.passed(checks):
        failed = "; ".join(f"{c.label}: {c.detail}" for c in checks if not c.ok)
        raise HTTPException(422, f"The endpoint did not pass the test. {failed}")
    report = [c.as_dict() for c in checks]
    with user_tx(user.id) as conn:
        conn.execute(
            """insert into workspace_models (workspace_id, enabled, base_url, api_key, chat_model, embed_model,
                   embed_dimensions, vision, transcribe_model, json_mode, version, test_report, tested_at, updated_by, updated_at)
               values (%(w)s, true, %(url)s, %(key)s, %(chat)s, %(embed)s, %(dims)s, %(vision)s, %(audio)s, %(json)s, 1,
                       %(report)s, now(), %(user)s, now())
               on conflict (workspace_id) do update set enabled = true, base_url = excluded.base_url,
                   api_key = excluded.api_key, chat_model = excluded.chat_model, embed_model = excluded.embed_model,
                   embed_dimensions = excluded.embed_dimensions, vision = excluded.vision,
                   transcribe_model = excluded.transcribe_model, json_mode = excluded.json_mode,
                   version = workspace_models.version + 1, test_report = excluded.test_report, tested_at = now(),
                   updated_by = excluded.updated_by, updated_at = now()""",
            {"w": workspace_id, "url": model.base_url, "key": vault.encrypt(_key(), model.api_key), "chat": model.chat_model,
             "embed": model.embed_model, "dims": model.embed_dimensions, "vision": model.vision,
             "audio": model.transcribe_model, "json": model.json_mode, "report": Jsonb(report), "user": user.id},
        )
        row = _row(conn, workspace_id)
        _start_reembed(conn, workspace_id, model.embed_identity, row["embedded_with"], mixed=row["reembed_state"] == "failed")
        row = _row(conn, workspace_id)
        rereading = " Sources are being re-read with its embedding model; chat, search and analysis pause until that finishes." \
            if row["reembed_state"] == "running" else ""
        notify_workspace(
            conn, workspace_id, f"models:{row['version']}",
            "This workspace now uses its own AI models" if not (stored and stored["enabled"]) else "This workspace's AI models were changed",
            f"Chat, analysis and embeddings go to {urlparse(model.base_url).hostname} only.{rereading}", MODELS_LINK,
        )
        logger.info("Workspace %s now uses its own models at %s", workspace_id, model.base_url)
        return _out(_row(conn, workspace_id), "owner")


@router.delete("/workspaces/{workspace_id}/models", response_model=ModelSettingsOut)
def use_shared_models(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    """Go back to Synapsed's shared models. The stored key is deleted."""
    with user_tx(user.id) as conn:
        require_role(conn, workspace_id, user.id, OWNER_ROLES, "change the workspace's AI models")
        row = _row(conn, workspace_id)
        if row is None:
            return _out(None, "owner")
        if row["reembed_state"] == "running":
            raise HTTPException(409, "Wait for the re-embed to finish before changing the models again.")
        conn.execute(
            """update workspace_models set enabled = false, api_key = null, version = version + 1, test_report = null,
                   tested_at = null, updated_by = %s, updated_at = now() where workspace_id = %s""",
            (user.id, workspace_id),
        )
        _start_reembed(conn, workspace_id, SHARED, row["embedded_with"], mixed=row["reembed_state"] == "failed")
        if row["enabled"]:
            notify_workspace(conn, workspace_id, f"models:{row['version'] + 1}", "This workspace is back on the shared AI models",
                             "Its own endpoint is no longer called, and its stored key was deleted.", MODELS_LINK)
        logger.info("Workspace %s is back on the shared models", workspace_id)
        return _out(_row(conn, workspace_id), "owner")


@router.post("/workspaces/{workspace_id}/models/reembed", response_model=ModelSettingsOut)
def continue_reembed(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    """Re-embed for up to about 40 seconds, then report progress. Call again until the state is 'idle'.

    Any member may move a running re-embed along: it is paused work an owner already chose, and everyone in the workspace
    is waiting on it (#341). Starting again after a failure stays with owners, who can also fix the endpoint."""
    with user_tx(user.id) as conn:
        role = _role(conn, workspace_id, user.id)
        row = _row(conn, workspace_id)
    if row is None or row["reembed_state"] == "idle":
        return _out(row, role)
    if row["reembed_state"] == "failed" and role not in OWNER_ROLES:
        raise HTTPException(403, "Only an owner can continue re-reading after it stopped.")
    target = own_model.from_row(row) if row["enabled"] else None
    identity = target.embed_identity if target else SHARED
    step = own_model_setup.reembed_step(lambda: user_tx(user.id), str(workspace_id), target, identity)
    with user_tx(user.id) as conn:
        return _out(_row(conn, workspace_id), role, busy=step["state"] == "busy")
