"""The weekly email: who gets it, what it says, the setting that turns it on, and the scheduled call that sends it.

The scheduler (a GitHub Actions job) calls POST /cron/weekly-digest once a week with the shared secret. Nobody is
signed in then, so the people to write to come from one narrow database function, and each person's campaigns are
then read as that person (row-level security still decides what they may see).
"""

import hmac
import logging
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

from app.api.notifications import anomalies_for
from app.core.auth import AuthUser, current_user
from app.core.config import Settings, get_settings
from app.core.database import get_pool, user_tx
from app.mailer import MailNotConfigured, render_digest, send_mail, unsubscribe_link, valid_unsubscribe

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["notifications"])

TOP_THEMES = 3


class PrefsOut(BaseModel):
    weekly_email: bool


class PrefsIn(BaseModel):
    weekly_email: bool


@router.get("/notification-prefs", response_model=PrefsOut)
def get_prefs(user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        row = conn.execute("select weekly_email from notification_prefs where user_id = %s", (user.id,)).fetchone()
    return {"weekly_email": bool(row and row["weekly_email"])}


@router.put("/notification-prefs", response_model=PrefsOut)
def set_prefs(body: PrefsIn, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        conn.execute(
            """insert into notification_prefs (user_id, weekly_email) values (%s, %s)
               on conflict (user_id) do update set weekly_email = excluded.weekly_email""", (user.id, body.weekly_email))
    return {"weekly_email": body.weekly_email}


def build_digest(user_id: UUID) -> list[dict]:
    """The user's campaigns that have something to say this week (as that user, so only theirs)."""
    out = []
    with user_tx(user_id) as conn:
        for c in conn.execute("select id, name from campaigns order by created_at").fetchall():
            fresh = conn.execute("select count(*) as n from insights where campaign_id = %s and created_at >= now() - interval '7 days'", (c["id"],)).fetchone()["n"]
            waiting = conn.execute("select count(*) as n from resources where campaign_id = %s and status = 'staged'", (c["id"],)).fetchone()["n"]
            changes = [f["message"] for f in anomalies_for(conn, c["id"])[0]]
            if not (fresh or waiting or changes):
                continue
            themes = conn.execute(
                "select label, business_impact as impact from themes where campaign_id = %s order by business_impact desc, frequency desc limit %s",
                (c["id"], TOP_THEMES)).fetchall()
            out.append({"name": c["name"], "new_insights": fresh, "waiting": waiting, "changes": changes,
                        "themes": [{"label": t["label"], "impact": float(t["impact"])} for t in themes]})
    return out


def send_digests(settings: Settings) -> dict:
    with get_pool().connection() as conn:  # no one is signed in; this one function is all that is read without a user
        people = conn.execute("select user_id, email, name from digest_recipients()").fetchall()
    sent = skipped = failed = 0
    for p in people:
        campaigns = build_digest(p["user_id"])
        if not campaigns:
            skipped += 1
            continue
        link = unsubscribe_link(settings, p["user_id"])
        html, text = render_digest(p["name"] or "", campaigns, settings.public_web_url.rstrip("/"), link)
        try:
            send_mail(settings, p["email"], "Your Synapsed week", html, text)
        except MailNotConfigured:
            raise
        except Exception:
            logger.exception("Could not send the weekly email to user %s", p["user_id"])
            failed += 1
            continue
        with user_tx(p["user_id"]) as conn:
            conn.execute("update notification_prefs set last_digest_at = now() where user_id = %s", (p["user_id"],))
        sent += 1
    return {"recipients": len(people), "sent": sent, "skipped": skipped, "failed": failed}


@router.post("/cron/weekly-digest")
def weekly_digest(authorization: str | None = Header(None), settings: Settings = Depends(get_settings)):
    if not settings.cron_secret or not hmac.compare_digest(authorization or "", f"Bearer {settings.cron_secret}"):
        raise HTTPException(401, "Not allowed")
    try:
        return send_digests(settings)
    except MailNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/email/unsubscribe", response_class=HTMLResponse)
def unsubscribe(user: UUID, token: str, settings: Settings = Depends(get_settings)):
    if not valid_unsubscribe(settings, user, token):
        raise HTTPException(400, "This link is not valid")
    with user_tx(user) as conn:
        conn.execute("update notification_prefs set weekly_email = false where user_id = %s", (user,))
    return HTMLResponse("<!doctype html><meta charset=utf-8><title>Weekly email off</title>"
                        "<body style=\"font-family:Arial,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem\">"
                        "<h1>The weekly email is off</h1><p>You will not get it again. You can turn it back on in Synapsed under Settings.</p></body>")
