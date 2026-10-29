"""A person's own Insights Studio arrangement: saved by hand, opened first, kept apart from the team's dashboard.

The team's dashboard (canvases.py) is shared and only owners and PMs change it. Everyone in the workspace, whatever
their role, can keep one arrangement of their own per campaign here.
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


class MyLayoutIn(BaseModel):
    doc: dict[str, Any]


class MyLayoutOut(BaseModel):
    doc: DashboardDoc | None  # None when the person has not saved one
    updated_at: datetime | None


@router.get("/campaigns/{campaign_id}/my-dashboard", response_model=MyLayoutOut)
def get_my_layout(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        row = conn.execute("select doc, updated_at from dashboard_prefs where campaign_id = %s and user_id = %s", (campaign_id, user.id)).fetchone()
    return row or {"doc": None, "updated_at": None}


@router.put("/campaigns/{campaign_id}/my-dashboard", response_model=MyLayoutOut)
def save_my_layout(campaign_id: UUID, body: MyLayoutIn, user: AuthUser = Depends(current_user)):
    require_campaign(user.id, campaign_id)
    try:
        doc = validated("dashboard", body.doc)
    except BadDocument as exc:
        raise HTTPException(422, str(exc)) from exc
    with user_tx(user.id) as conn:
        return conn.execute(
            """insert into dashboard_prefs (user_id, campaign_id, doc) values (%s, %s, %s)
               on conflict (user_id, campaign_id) do update set doc = excluded.doc, updated_at = now()
               returning doc, updated_at""",
            (user.id, campaign_id, Jsonb(doc))).fetchone()


@router.delete("/campaigns/{campaign_id}/my-dashboard", status_code=204)
def reset_my_layout(campaign_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Go back to the team's dashboard."""
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        conn.execute("delete from dashboard_prefs where campaign_id = %s and user_id = %s", (campaign_id, user.id))
