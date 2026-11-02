"""A person's own Insights Studio arrangement: saved by hand, opened first, kept apart from the team's dashboard.

The team's dashboards (canvases.py) are shared and only owners and PMs change them. Everyone in the workspace, whatever
their role, can keep one arrangement of their own for each dashboard here.

The routes under /campaigns/{id}/my-dashboard are the older, one-per-campaign form. They keep working for a page that has
not been reloaded yet: they read and write the arrangement of the campaign's "Main" dashboard, or the one that belongs to
no saved dashboard when there is none.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from app.api.common import require_campaign
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx
from app.models.canvas_docs import BadDocument, DashboardDoc, validated

router = APIRouter(prefix="/api/v1", tags=["my layout"])

NO_DASHBOARD = "00000000-0000-0000-0000-000000000000"  # what the unique index reads a null canvas_id as


class MyLayoutIn(BaseModel):
    doc: dict[str, Any]


class MyLayoutOut(BaseModel):
    doc: DashboardDoc | None  # None when the person has not saved one
    updated_at: datetime | None


def _read(user_id: UUID, campaign_id: UUID, canvas_id: UUID | None) -> dict:
    with user_tx(user_id) as conn:
        row = conn.execute(
            "select doc, updated_at from dashboard_prefs where user_id = %s and campaign_id = %s and canvas_id is not distinct from %s",
            (user_id, campaign_id, canvas_id)).fetchone()
    return row or {"doc": None, "updated_at": None}


def _write(user_id: UUID, campaign_id: UUID, canvas_id: UUID | None, raw: dict) -> dict:
    try:
        doc = validated("dashboard", raw)
    except BadDocument as exc:
        raise HTTPException(422, str(exc)) from exc
    with user_tx(user_id) as conn:
        return conn.execute(
            f"""insert into dashboard_prefs (user_id, campaign_id, canvas_id, doc) values (%s, %s, %s, %s)
                on conflict (user_id, campaign_id, (coalesce(canvas_id, '{NO_DASHBOARD}'::uuid))) do update set doc = excluded.doc, updated_at = now()
                returning doc, updated_at""",
            (user_id, campaign_id, canvas_id, Jsonb(doc))).fetchone()


def _reset(user_id: UUID, campaign_id: UUID, canvas_id: UUID | None) -> None:
    with user_tx(user_id) as conn:
        conn.execute("delete from dashboard_prefs where user_id = %s and campaign_id = %s and canvas_id is not distinct from %s",
                     (user_id, campaign_id, canvas_id))


def _dashboard(user_id: UUID, canvas_id: UUID) -> UUID:
    """The campaign a dashboard belongs to (404 if it is not the user's, or is not a dashboard)."""
    with user_tx(user_id) as conn:
        row = conn.execute("select campaign_id, kind from canvases where id = %s", (canvas_id,)).fetchone()
    if row is None or row["kind"] != "dashboard":
        raise HTTPException(404, "Dashboard not found")
    return row["campaign_id"]


def _main(user_id: UUID, campaign_id: UUID) -> UUID | None:
    require_campaign(user_id, campaign_id)
    with user_tx(user_id) as conn:
        row = conn.execute("select id from canvases where campaign_id = %s and kind = 'dashboard' and name = 'Main'", (campaign_id,)).fetchone()
    return row["id"] if row else None


# One arrangement per dashboard

@router.get("/canvases/{canvas_id}/my-layout", response_model=MyLayoutOut)
def get_my_layout_for(canvas_id: UUID, user: AuthUser = Depends(current_user)):
    return _read(user.id, _dashboard(user.id, canvas_id), canvas_id)


@router.put("/canvases/{canvas_id}/my-layout", response_model=MyLayoutOut)
def save_my_layout_for(canvas_id: UUID, body: MyLayoutIn, user: AuthUser = Depends(current_user)):
    return _write(user.id, _dashboard(user.id, canvas_id), canvas_id, body.doc)


@router.delete("/canvases/{canvas_id}/my-layout", status_code=204)
def reset_my_layout_for(canvas_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Go back to the team's version of this dashboard."""
    _reset(user.id, _dashboard(user.id, canvas_id), canvas_id)


# The older form, one per campaign

@router.get("/campaigns/{campaign_id}/my-dashboard", response_model=MyLayoutOut)
def get_my_layout(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    return _read(user.id, campaign_id, _main(user.id, campaign_id))


@router.put("/campaigns/{campaign_id}/my-dashboard", response_model=MyLayoutOut)
def save_my_layout(campaign_id: UUID, body: MyLayoutIn, user: AuthUser = Depends(current_user)):
    return _write(user.id, campaign_id, _main(user.id, campaign_id), body.doc)


@router.delete("/campaigns/{campaign_id}/my-dashboard", status_code=204)
def reset_my_layout(campaign_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Go back to the team's dashboard."""
    _reset(user.id, campaign_id, _main(user.id, campaign_id))
