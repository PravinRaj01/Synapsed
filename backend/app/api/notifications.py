"""Notifications: what changed in a campaign and what needs a decision, shown in the header bell.

The server writes them after an analysis run. They are shared by everyone in the workspace; whether a person has
seen them is one timestamp per person (everything newer is unread), so "mark all read" never hides them from others.
"""

import logging
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ai_pipeline import anomalies
from app.api.common import require_campaign
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["notifications"])

LIST_LIMIT = 20
KEEP_DAYS_UNREAD_FOR_NEW_PEOPLE = 7  # someone who has never opened the bell sees only the last week as unread


def anomalies_for(conn, campaign_id: UUID, days_of_data: float | None = None) -> tuple[list[dict], float]:
    """The campaign's notable changes this week, and how many days of data they were judged against."""
    if days_of_data is None:
        days_of_data = float(conn.execute(
            "select coalesce(extract(epoch from (now() - min(occurred_at))) / 86400, 0) as d from insights where campaign_id = %s",
            (campaign_id,)).fetchone()["d"])
    rows = conn.execute(
        """select t.id as theme_id, t.label, floor(extract(epoch from (now() - i.occurred_at)) / 604800)::int as w,
                  count(*) as n, sum(i.severity) as severity_sum
           from insights i join themes t on t.id = i.theme_id
           where i.campaign_id = %s and i.occurred_at >= now() - make_interval(weeks => %s)
           group by t.id, t.label, w""", (campaign_id, anomalies.MAX_HISTORY_WEEKS + 1)).fetchall()
    by_theme: dict[str, dict] = {}
    for row in rows:
        entry = by_theme.setdefault(str(row["theme_id"]), {"label": row["label"], "counts": {}, "sev": {}})
        entry["counts"][row["w"]] = row["n"]
        entry["sev"][row["w"]] = float(row["severity_sum"])
    flagged = anomalies.find([anomalies.ThemeWeeks(tid, e["label"], e["counts"], e["sev"]) for tid, e in by_theme.items()], days_of_data)
    return flagged, days_of_data


def notify_after_run(user_id: UUID, campaign_id: UUID) -> int:
    """Turn what an analysis run left behind into notifications, once each. Returns how many were new."""
    today = datetime.now(timezone.utc).date()
    year, week, _ = today.isocalendar()
    made = 0
    with user_tx(user_id) as conn:
        flagged, _days = anomalies_for(conn, campaign_id)
        wanted = [("anomaly", f"anomaly:{f['theme_id']}:{f['kind']}:{year}-{week}", f["message"], None, "/roadmap/problem-space") for f in flagged]
        staged = conn.execute("select count(*) as n from resources where campaign_id = %s and status = 'staged'", (campaign_id,)).fetchone()["n"]
        if staged:
            wanted.append(("review", f"review:{staged}:{today.isoformat()}", f"{staged} {'source is' if staged == 1 else 'sources are'} waiting for your review",
                           "Nothing is analysed until you approve it.", "/vault"))
        for kind, key, title, body, link in wanted:
            made += conn.execute(
                """insert into notifications (campaign_id, kind, title, body, link, dedupe_key) values (%s, %s, %s, %s, %s, %s)
                   on conflict (campaign_id, dedupe_key) do nothing""",
                (campaign_id, kind, title, body, link, key)).rowcount
    return made


def notify_workspace(conn, workspace_id, key: str, title: str, body: str | None = None, link: str | None = None) -> int:
    """An 'info' notification in every campaign of the workspace (the bell is per campaign), once per key."""
    return conn.execute(
        """insert into notifications (campaign_id, kind, title, body, link, dedupe_key)
           select id, 'info', %s, %s, %s, %s from campaigns where workspace_id = %s
           on conflict (campaign_id, dedupe_key) do nothing""",
        (title[:200], body, link, key, workspace_id)).rowcount


def notify_quietly(user_id: UUID, campaign_id: UUID) -> None:
    """notify_after_run for a background thread: a failure here must never fail the analysis that just succeeded."""
    try:
        notify_after_run(user_id, campaign_id)
    except Exception:
        logger.exception("Could not create notifications for campaign %s", campaign_id)


class NotificationOut(BaseModel):
    id: UUID
    kind: str
    title: str
    body: str | None
    link: str | None
    created_at: datetime
    unread: bool


class NotificationsOut(BaseModel):
    unread: int
    items: list[NotificationOut]


@router.get("/campaigns/{campaign_id}/notifications", response_model=NotificationsOut)
def list_notifications(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        prefs = conn.execute(
            """insert into notification_prefs (user_id, read_until) values (%s, now() - make_interval(days => %s))
               on conflict (user_id) do update set user_id = excluded.user_id returning read_until, cleared_until""",
            (user.id, KEEP_DAYS_UNREAD_FOR_NEW_PEOPLE)).fetchone()
        read_until, cleared_until = prefs["read_until"], prefs["cleared_until"]  # cleared_until is null until the person clears
        rows = conn.execute(
            """select id, kind, title, body, link, created_at, created_at > %s as unread
               from notifications where campaign_id = %s and created_at > coalesce(%s::timestamptz, '-infinity')
               order by created_at desc, id limit %s""",
            (read_until, campaign_id, cleared_until, LIST_LIMIT)).fetchall()
        unread = conn.execute(
            "select count(*) as n from notifications where campaign_id = %s and created_at > %s and created_at > coalesce(%s::timestamptz, '-infinity')",
            (campaign_id, read_until, cleared_until)).fetchone()["n"]
    return {"unread": unread, "items": rows}


@router.post("/notifications/clear", status_code=204)
def clear_all(user: AuthUser = Depends(current_user)) -> None:
    """Hide everything up to now from this person (and count it as read). Teammates still see it."""
    with user_tx(user.id) as conn:
        conn.execute(
            """insert into notification_prefs (user_id, read_until, cleared_until) values (%s, now(), now())
               on conflict (user_id) do update set read_until = now(), cleared_until = now()""", (user.id,))


@router.post("/notifications/read", status_code=204)
def mark_all_read(user: AuthUser = Depends(current_user)) -> None:
    """The person has seen everything up to now."""
    with user_tx(user.id) as conn:
        conn.execute(
            """insert into notification_prefs (user_id, read_until) values (%s, now())
               on conflict (user_id) do update set read_until = now()""", (user.id,))
