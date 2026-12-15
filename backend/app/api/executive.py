"""The executive report: one read-only page for stakeholders, built from the campaign's own data.

The numbers come from plain code. The written summary is a model call whose text is dropped if it states a figure
that is not in the data (ai_pipeline/narrative.py); it is stored against a hash of what it was written from, so a
reload, or another person opening the page, does not spend another model call until the data changes.
"""

import logging
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ai_pipeline import own_model
from ai_pipeline import executive, narrative
from ai_pipeline.providers import Completion, chain_for, complete
from ai_pipeline.telemetry import record_completion
from app.api.common import require_campaign, require_campaign_manager
from app.api.report import ROADMAP_SELECT
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import user_tx
from app.core.rate_limit import consume, limits_for

logger = logging.getLogger("synapsed.executive")
router = APIRouter(prefix="/api/v1", tags=["executive report"])

TOP_THEMES = 5
TOP_PERSONAS = 5
Quadrant = Literal["quick_win", "big_bet", "fill_in", "money_pit"]


class HealthOut(BaseModel):
    score: int | None  # 0-100, None when there is nothing to score yet
    label: str | None
    insights: int
    negative: int
    weighted_negative: float
    formula: str


class NumbersOut(BaseModel):
    sources: int
    insights: int
    themes: int
    critical: int
    feature_requests: int
    segments: int
    roadmap_items: int


class TopThemeOut(BaseModel):
    id: UUID
    label: str
    color: str
    frequency: int
    business_impact: float
    sources: int
    quotes: int
    confidence_score: int | None  # the roadmap card's, 1-10
    recommendation: str | None  # the card's title
    detail: str | None  # the card's description
    horizon: Literal["now", "next", "later"] | None


class MatrixItemOut(BaseModel):
    id: UUID
    title: str
    theme: str | None
    impact_score: int
    ease_score: int
    ice_score: int
    horizon: Literal["now", "next", "later"]
    quadrant: Quadrant


class QuadrantOut(BaseModel):
    key: Quadrant
    label: str


class PlanItemOut(BaseModel):
    id: UUID
    title: str
    theme: str | None
    ice_score: int
    outcome: str


class ReportPersonaOut(BaseModel):
    """A customer group the team has written up, with how much of the feedback comes from it."""
    name: str
    segment: str
    weight: float
    pain_points: int
    share: int  # percent of all pain points and requests
    frustrations: list[str] = []


class ExecutiveReportOut(BaseModel):
    campaign: str
    generated_at: datetime
    numbers: NumbersOut
    health: HealthOut
    summary: str | None
    top_themes: list[TopThemeOut]
    matrix: list[MatrixItemOut]
    quadrants: list[QuadrantOut]
    plan: dict[Literal["now", "next", "later"], list[PlanItemOut]]
    personas: list[ReportPersonaOut] = []  # empty when the campaign has none (and in share links frozen before personas were added)


HEALTH_FORMULA = ("100 minus the severity-weighted share of negative pain points. Every pain point counts once; a negative one "
                  "counts its severity out of 5 against the score.")


def call_llm(messages: list[dict]) -> Completion:
    """The model call for the summary; tests replace this."""
    return complete(messages, chain_for("en"), max_tokens=400)


def summary_for(user_id, campaign_id: UUID, facts: dict, force: bool = False) -> str | None:
    """The stored summary for these facts, or a fresh one (stored if it passed the figure check).
    `force` writes it again even when the facts are unchanged; if that cannot be done, the stored one stays."""
    key = executive.input_hash(facts)
    with user_tx(user_id) as conn:
        row = conn.execute("select input_hash, summary from executive_summaries where campaign_id = %s", (campaign_id,)).fetchone()
    stored = row["summary"] if row and row["input_hash"] == key else None
    if stored and not force:
        return stored
    settings = get_settings()
    if settings.rate_limit_enabled and consume(user_id, "forecast", *limits_for("forecast", settings)) is not None:
        return stored  # over the limit: the report still shows, with the stored summary if there is one

    def record(completion: Completion) -> None:
        try:
            with user_tx(user_id) as conn:
                record_completion(conn, campaign_id, "executive_summary", completion)
        except Exception:
            logger.warning("Could not record telemetry", exc_info=True)

    text = narrative.narrate(facts, call_llm, record, system=executive.SUMMARY_PROMPT)
    if text:
        with user_tx(user_id) as conn:
            conn.execute(
                """insert into executive_summaries (campaign_id, input_hash, summary) values (%s, %s, %s)
                   on conflict (campaign_id) do update set input_hash = excluded.input_hash, summary = excluded.summary, created_at = now()""",
                (campaign_id, key, text))
    return text or stored


def build_report(user_id, campaign_id: UUID, force_summary: bool = False) -> dict:
    """The report's data as the given user sees it. Also what a share link freezes."""
    with user_tx(user_id) as conn:
        name = conn.execute("select name from campaigns where id = %s", (campaign_id,)).fetchone()["name"]
        insights = conn.execute("select sentiment, severity, kind from insights where campaign_id = %s", (campaign_id,)).fetchall()
        counts = conn.execute(
            """select (select count(*) from resources where campaign_id = %(c)s and status = 'approved') as sources,
                      (select count(*) from themes where campaign_id = %(c)s) as themes,
                      (select count(*) from segments where campaign_id = %(c)s) as segments""", {"c": campaign_id}).fetchone()
        themes = conn.execute(
            """select t.id, t.label, t.color_code as color, t.frequency, t.business_impact,
                      (select count(distinct c.resource_id) from citations c join insights i on i.id = c.insight_id where i.theme_id = t.id) as sources,
                      (select count(*) from citations c join insights i on i.id = c.insight_id where i.theme_id = t.id) as quotes,
                      card.confidence_score, card.title as recommendation, card.description as detail, card.horizon
               from themes t
               left join lateral (select confidence_score, title, description, horizon from roadmap_items r
                                  where r.theme_id = t.id order by r.ice_score desc limit 1) card on true
               where t.campaign_id = %s order by t.business_impact desc, t.frequency desc, t.label limit %s""",
            (campaign_id, TOP_THEMES)).fetchall()
        cards = conn.execute(ROADMAP_SELECT + " where r.campaign_id = %s order by r.ice_score desc, r.title", (campaign_id,)).fetchall()
        persona_rows = conn.execute(
            """select p.name, s.name as segment, s.weight, p.attributes,
                      (select count(*) from insights i where i.segment_id = s.id) as pain_points
               from personas p join segments s on s.id = p.segment_id
               where p.campaign_id = %s order by pain_points desc, s.name, p.name limit %s""", (campaign_id, TOP_PERSONAS)).fetchall()
        theme_sizes = {r["id"]: r for r in conn.execute(
            """select t.id, t.frequency, (select count(distinct c.resource_id) from citations c join insights i on i.id = c.insight_id where i.theme_id = t.id) as sources
               from themes t where t.campaign_id = %s""", (campaign_id,)).fetchall()}

    total = len(insights)
    health = executive.health_score(insights)
    numbers = {
        "sources": counts["sources"], "insights": total, "themes": counts["themes"], "segments": counts["segments"],
        "critical": sum(1 for i in insights if i["severity"] >= 4), "feature_requests": sum(1 for i in insights if i["kind"] == "feature_request"),
        "roadmap_items": len(cards),
    }
    matrix = [{**{k: c[k] for k in ("id", "title", "theme", "impact_score", "ease_score", "ice_score", "horizon")},
               "quadrant": executive.quadrant(c["impact_score"], c["ease_score"])} for c in cards]
    plan: dict[str, list[dict]] = {"now": [], "next": [], "later": []}
    for card in cards:
        size = theme_sizes.get(card["theme_id"], {"frequency": 0, "sources": 0})
        plan[card["horizon"]].append({
            "id": card["id"], "title": card["title"], "theme": card["theme"], "ice_score": card["ice_score"],
            "outcome": executive.outcome(size["frequency"], size["sources"], total)})

    facts = {
        "campaign": name, "health_score": health["score"], "health_label": health["label"], "pain_points_and_requests": total,
        "sources": numbers["sources"], "critical_pain_points": numbers["critical"],
        "top_themes": [{"label": t["label"], "mentions": t["frequency"], "business_impact": float(t["business_impact"])} for t in themes[:3]],
        "planned_now": [c["title"] for c in cards if c["horizon"] == "now"][:3],
    }
    summary = summary_for(user_id, campaign_id, facts, force_summary) if total else None
    return {
        "campaign": name, "generated_at": datetime.now(timezone.utc), "numbers": numbers,
        "health": {**health, "formula": HEALTH_FORMULA}, "summary": summary,
        "top_themes": [{**t, "business_impact": float(t["business_impact"])} for t in themes],
        "matrix": matrix, "quadrants": [{"key": k, "label": v} for k, v in executive.QUADRANT_LABEL.items()], "plan": plan,
        "personas": [{"name": p["name"], "segment": p["segment"], "weight": float(p["weight"]), "pain_points": p["pain_points"],
                      "share": round(100 * p["pain_points"] / total) if total else 0,
                      "frustrations": ((p["attributes"] or {}).get("frustrations") or [])[:2]} for p in persona_rows],
    }


@router.get("/campaigns/{campaign_id}/executive-report", response_model=ExecutiveReportOut)
def executive_report(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """Summary numbers, the health score, the top themes with their recommendation, the priority matrix and Now / Next / Later."""
    require_campaign(user.id, campaign_id)
    own_model.use_for_campaign(user.id, campaign_id)
    return build_report(user.id, campaign_id)


@router.post("/campaigns/{campaign_id}/executive-report/refresh", response_model=ExecutiveReportOut)
def refresh_executive_report(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """The report rebuilt now, with the written summary written again. Owners and PMs only: it can spend a model call."""
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, "refresh the report")
        own_model.use_for_campaign(user.id, campaign_id, conn=conn)
    return build_report(user.id, campaign_id, force_summary=True)
