"""Reads and edits behind the Problem Space Report, the resource viewer, the roadmap and the dashboard.

Everything runs under the signed-in user's row-level security, so a foreign id is "not found".
"""

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from ai_pipeline import anomalies
from ai_pipeline.analysis.scoring import DEFAULT_SEGMENT_WEIGHT, clamp_score, confidence_parts, theme_sentiment
from ai_pipeline.analysis.theme_nodes import plan_items
from ai_pipeline.context import product_context
from ai_pipeline.providers import AllProvidersFailed, Completion, chain_for, complete
from ai_pipeline.telemetry import record_completion
from app.api.common import require_campaign, require_campaign_manager
from app.api.runs import RUN_NODE, _status
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx
from app.core.rate_limit import limited

router = APIRouter(prefix="/api/v1", tags=["report"])

TOP_USE_CASES = 5
TOP_THEMES = 5
RECENT = 5
TREND_DAYS = 7
WEEKS_SHOWN = 8
MAX_THEME_INSIGHTS = 200


# ---------------------------------------------------------------- response shapes

class ThemeSegmentOut(BaseModel):
    segment_id: str | None
    name: str
    tier: str | None
    insights: int


class UseCaseOut(BaseModel):
    use_case: str
    insights: int


class ThemeRowOut(BaseModel):
    id: UUID
    label: str
    description: str | None
    color: str
    frequency: int
    business_impact: float  # 0-100, relative to the campaign's strongest theme
    sentiment: Literal["positive", "neutral", "negative", "mixed"]
    sentiment_counts: dict[str, int]
    sentiment_net: float  # -1 to 1
    average_severity: float | None
    kinds: dict[str, int]
    sources: int  # distinct sources that mention the theme
    segments: list[ThemeSegmentOut]
    use_cases: list[UseCaseOut]


class QuoteOut(BaseModel):
    resource_id: UUID
    resource_title: str
    chunk_id: UUID | None
    text_snippet: str
    start_offset: int
    end_offset: int


class ThemeInsightOut(BaseModel):
    id: UUID
    summary_text: str
    use_case: str | None
    severity: int
    sentiment: Literal["positive", "neutral", "negative"]
    kind: Literal["pain_point", "feature_request"]
    confidence_score: float | None
    segment_id: UUID | None
    segment: str | None
    created_at: datetime
    citations: list[QuoteOut]


class ThemeDetailOut(BaseModel):
    id: UUID
    campaign_id: UUID
    label: str
    description: str | None
    color: str
    frequency: int
    business_impact: float
    insights: list[ThemeInsightOut]


class HighlightOut(BaseModel):
    citation_id: UUID
    insight_id: UUID
    start_offset: int
    end_offset: int
    text_snippet: str
    insight: str
    theme_id: UUID | None
    theme: str | None
    color: str | None


class ResourceDetailOut(BaseModel):
    id: UUID
    campaign_id: UUID
    title: str
    source_type: str
    source_url: str | None
    language: str | None
    status: Literal["staged", "approved", "rejected"]
    content: str
    summary: str | None
    pii_redacted: bool
    pii_note: str | None
    segment_id: UUID | None
    segment: str | None
    analyzed_at: datetime | None
    created_at: datetime
    highlights: list[HighlightOut]


class RoadmapItemOut(BaseModel):
    id: UUID
    campaign_id: UUID
    theme_id: UUID | None
    theme: str | None
    color: str | None
    insight_id: UUID | None
    title: str
    description: str
    horizon: Literal["now", "next", "later"]
    impact_score: int
    confidence_score: int
    ease_score: int
    ice_score: int
    created_at: datetime


class ResourceCountsOut(BaseModel):
    total: int
    staged: int
    approved: int
    rejected: int
    waiting_for_analysis: int


class TopThemeOut(BaseModel):
    id: UUID
    label: str
    color: str
    frequency: int
    business_impact: float


class RecentResourceOut(BaseModel):
    insights_found: int = 0
    id: UUID
    title: str
    source_type: str
    status: str
    language: str | None
    created_at: datetime


class LastRunOut(BaseModel):
    run_id: UUID
    started_at: datetime
    status: str  # running | done | error | stalled


class ModelUsageOut(BaseModel):
    model_used: str
    calls: int
    tokens: int
    fallbacks: int


class TelemetryOut(BaseModel):
    calls: int
    tokens: int
    fallbacks: int
    by_model: list[ModelUsageOut]


class PeriodCountOut(BaseModel):
    current: int
    previous: int


class TrendOut(BaseModel):
    days: int
    resources: PeriodCountOut
    insights: PeriodCountOut
    themes: PeriodCountOut


class SegmentShareOut(BaseModel):
    name: str
    insights: int


class WeekOut(BaseModel):
    week: str  # the Monday, ISO date
    insights: int


class AnomalyOut(BaseModel):
    kind: Literal["spike", "new", "severity"]
    theme_id: UUID
    label: str
    current: int  # mentions in the last 7 days
    usual: float  # in a usual week
    message: str


class OverviewOut(BaseModel):
    critical: int  # pain points of severity 4 or 5
    feature_requests: int
    top_segment: SegmentShareOut | None
    segment_shares: list[SegmentShareOut]
    weekly: list[WeekOut]  # the last WEEKS_SHOWN weeks, oldest first, empty weeks included
    anomalies: list[AnomalyOut]
    enough_history: bool  # whether there are earlier weeks to compare with (anomalies are only looked for if so)
    resources: ResourceCountsOut
    insights: int
    themes: int
    roadmap_items: int
    segments: int
    sentiment: dict[str, int]
    trend: TrendOut
    top_themes: list[TopThemeOut]
    recent_resources: list[RecentResourceOut]
    last_run: LastRunOut | None
    telemetry: TelemetryOut


# ---------------------------------------------------------------- themes (the Problem Space Report)

def build_theme_rows(themes: list[dict], insights: list[dict], sources: dict[str, int], segments: dict[str, dict]) -> list[dict]:
    """One report row per theme, strongest first. Pure: the caller supplies the rows from the database."""
    by_theme: dict[str, list[dict]] = defaultdict(list)
    for insight in insights:
        by_theme[str(insight["theme_id"])].append(insight)

    rows = []
    for theme in themes:
        mine = by_theme.get(str(theme["id"]), [])
        sentiment = theme_sentiment([i["sentiment"] for i in mine])
        per_segment = Counter(str(i["segment_id"]) if i["segment_id"] else None for i in mine)
        use_cases = Counter(i["use_case"] for i in mine if i["use_case"])
        rows.append({
            "id": theme["id"], "label": theme["label"], "description": theme["description"],
            "color": theme["color_code"], "frequency": theme["frequency"], "business_impact": theme["business_impact"],
            "sentiment": sentiment.label, "sentiment_counts": sentiment.counts, "sentiment_net": sentiment.net,
            "average_severity": round(sum(i["severity"] for i in mine) / len(mine), 1) if mine else None,
            "kinds": dict(Counter(i["kind"] for i in mine)),
            "sources": sources.get(str(theme["id"]), 0),
            "segments": [
                {"segment_id": key, "name": segments[key]["name"] if key else "No segment",
                 "tier": segments[key]["tier"] if key else None, "insights": count}
                for key, count in per_segment.most_common() if key is None or key in segments
            ],
            "use_cases": [{"use_case": name, "insights": count} for name, count in use_cases.most_common(TOP_USE_CASES)],
        })
    return sorted(rows, key=lambda r: (-float(r["business_impact"]), -r["frequency"], r["label"]))


@router.get("/campaigns/{campaign_id}/themes", response_model=list[ThemeRowOut])
def list_themes(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """The Problem Space Report: themes with frequency, Business Impact, sentiment, segments and use cases."""
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        themes = conn.execute(
            "select id, label, description, color_code, frequency, business_impact from themes where campaign_id = %s",
            (campaign_id,),
        ).fetchall()
        insights = conn.execute(
            "select theme_id, segment_id, use_case, sentiment, severity, kind from insights "
            "where campaign_id = %s and theme_id is not null",
            (campaign_id,),
        ).fetchall()
        sources = {
            str(r["theme_id"]): r["n"]
            for r in conn.execute(
                """select i.theme_id, count(distinct c.resource_id) as n from citations c
                   join insights i on i.id = c.insight_id where i.campaign_id = %s and i.theme_id is not null
                   group by i.theme_id""",
                (campaign_id,),
            ).fetchall()
        }
        segments = {
            str(r["id"]): r
            for r in conn.execute("select id, name, tier from segments where campaign_id = %s", (campaign_id,)).fetchall()
        }
    return build_theme_rows(themes, insights, sources, segments)


@router.get("/themes/{theme_id}", response_model=ThemeDetailOut)
def get_theme(theme_id: UUID, user: AuthUser = Depends(current_user)):
    """A theme with its insights and, for each, the quotes that back it up."""
    with user_tx(user.id) as conn:
        theme = conn.execute(
            "select id, campaign_id, label, description, color_code as color, frequency, business_impact "
            "from themes where id = %s",
            (theme_id,),
        ).fetchone()
        if theme is None:
            raise HTTPException(404, "Theme not found")
        insights = conn.execute(
            """select i.id, i.summary_text, i.use_case, i.severity, i.sentiment, i.kind, i.confidence_score,
                      i.segment_id, s.name as segment, i.created_at
               from insights i left join segments s on s.id = i.segment_id
               where i.theme_id = %s order by i.severity desc, i.created_at limit %s""",
            (theme_id, MAX_THEME_INSIGHTS),
        ).fetchall()
        citations = conn.execute(
            """select c.insight_id, c.resource_id, r.title as resource_title, c.chunk_id, c.text_snippet,
                      c.start_offset, c.end_offset
               from citations c join resources r on r.id = c.resource_id
               where c.insight_id = any(%s::uuid[]) order by c.start_offset""",
            ([i["id"] for i in insights],),
        ).fetchall()
    quotes: dict[UUID, list[dict]] = defaultdict(list)
    for c in citations:
        quotes[c["insight_id"]].append({k: v for k, v in c.items() if k != "insight_id"})
    return {**theme, "insights": [{**i, "citations": quotes.get(i["id"], [])} for i in insights]}


# ---------------------------------------------------------------- the pain-point explorer

class InsightRowOut(BaseModel):
    id: UUID
    summary_text: str
    quote: str | None
    resource_id: UUID | None
    resource_title: str | None
    start_offset: int | None
    end_offset: int | None
    theme_id: UUID | None
    theme: str | None
    color: str | None
    segment_id: UUID | None
    segment: str | None
    use_case: str | None
    severity: int
    sentiment: Literal["positive", "neutral", "negative"]
    kind: Literal["pain_point", "feature_request"]
    created_at: datetime


class InsightPageOut(BaseModel):
    total: int
    limit: int
    offset: int
    items: list[InsightRowOut]


INSIGHT_SORTS = {
    "severity": "i.severity desc, i.created_at desc, i.id",
    "newest": "i.created_at desc, i.id",
    "theme": "t.label nulls last, i.severity desc, i.id",
}
INSIGHT_FROM = """from insights i
    left join themes t on t.id = i.theme_id
    left join segments s on s.id = i.segment_id
    left join lateral (
        select c.resource_id, c.text_snippet, c.start_offset, c.end_offset, r.title
        from citations c join resources r on r.id = c.resource_id
        where c.insight_id = i.id order by c.start_offset limit 1
    ) q on true"""


def _like(text: str) -> str:
    """A search word as a LIKE pattern that matches it literally."""
    return "%" + text.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"


@router.get("/campaigns/{campaign_id}/insights", response_model=InsightPageOut)
def list_insights(
    campaign_id: UUID,
    theme_id: UUID | None = None,
    segment_id: str | None = Query(None, description="A segment id, or 'none' for pain points with no segment"),
    severity_min: int = Query(1, ge=1, le=5),
    kind: Literal["pain_point", "feature_request"] | None = None,
    sentiment: Literal["positive", "neutral", "negative"] | None = None,
    resource_id: UUID | None = None,
    q: str | None = Query(None, max_length=200),
    sort: Literal["severity", "newest", "theme"] = "severity",
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user: AuthUser = Depends(current_user),
):
    """The individual pain points of a campaign, filtered, sorted and paged, each with the quote behind it."""
    require_campaign(user.id, campaign_id)
    where, params = ["i.campaign_id = %(campaign)s"], {"campaign": campaign_id, "limit": limit, "offset": offset}
    if theme_id:
        where.append("i.theme_id = %(theme)s")
        params["theme"] = theme_id
    if segment_id == "none":
        where.append("i.segment_id is null")
    elif segment_id:
        try:
            params["segment"] = UUID(segment_id)
        except ValueError:
            raise HTTPException(422, "segment_id must be a segment id or 'none'") from None
        where.append("i.segment_id = %(segment)s")
    if severity_min > 1:
        where.append("i.severity >= %(severity)s")
        params["severity"] = severity_min
    if kind:
        where.append("i.kind = %(kind)s")
        params["kind"] = kind
    if sentiment:
        where.append("i.sentiment = %(sentiment)s")
        params["sentiment"] = sentiment
    if resource_id:
        where.append("exists (select 1 from citations c2 where c2.insight_id = i.id and c2.resource_id = %(resource)s)")
        params["resource"] = resource_id
    if q and q.strip():
        where.append("(i.summary_text ilike %(like)s or exists (select 1 from citations c3 where c3.insight_id = i.id and c3.text_snippet ilike %(like)s))")
        params["like"] = _like(q.strip())
    condition = " and ".join(where)
    with user_tx(user.id) as conn:
        total = conn.execute(f"select count(*) as n {INSIGHT_FROM} where {condition}", params).fetchone()["n"]
        rows = conn.execute(
            f"""select i.id, i.summary_text, q.text_snippet as quote, q.resource_id, q.title as resource_title,
                       q.start_offset, q.end_offset, i.theme_id, t.label as theme, t.color_code as color,
                       i.segment_id, s.name as segment, i.use_case, i.severity, i.sentiment, i.kind, i.created_at
                {INSIGHT_FROM} where {condition} order by {INSIGHT_SORTS[sort]} limit %(limit)s offset %(offset)s""",
            params,
        ).fetchall()
    return {"total": total, "limit": limit, "offset": offset, "items": rows}


# ---------------------------------------------------------------- why a theme ranks where it does

class SegmentPartOut(BaseModel):
    segment_id: UUID | None
    name: str
    weight: float
    insights: int
    points: float  # what this segment adds to the theme's raw score: its weight x the severities of its pain points
    share: float  # of the theme's raw score, 0 to 1


class SourcePartOut(BaseModel):
    resource_id: UUID
    title: str
    insights: int


class ConfidenceOut(BaseModel):
    sources: int
    mentions: int
    cohesion: float | None  # how closely the theme's pain points agree with each other, 0 to 1
    sources_points: float  # out of 4
    mentions_points: float  # out of 3
    agreement_points: float  # out of 3
    score: int  # 1 to 10, the confidence on the theme's roadmap card


class BreakdownOut(BaseModel):
    theme_id: UUID
    label: str
    business_impact: float  # 0-100, against the strongest theme
    raw: float  # the sum behind it: weight x severity over every pain point in the theme
    strongest_raw: float | None  # the same sum for the strongest theme (the one that scores 100)
    segments: list[SegmentPartOut]
    severity: dict[str, int]  # "1" to "5" -> how many pain points
    kinds: dict[str, int]
    sentiment: dict[str, int]
    sources: list[SourcePartOut]  # the sources that gave the most
    source_count: int
    confidence: ConfidenceOut


@router.get("/themes/{theme_id}/breakdown", response_model=BreakdownOut)
def theme_breakdown(theme_id: UUID, user: AuthUser = Depends(current_user)):
    """Why a theme ranks where it does: which customer groups add to its score, how severe the pain points are, which
    sources they came from, and how sure the roadmap card can be. It uses the stored scores and the same sums."""
    with user_tx(user.id) as conn:
        theme = conn.execute("select id, label, business_impact from themes where id = %s", (theme_id,)).fetchone()
        if theme is None:
            raise HTTPException(404, "Theme not found")
        parts = conn.execute(
            """select s.id as segment_id, coalesce(s.name, 'No segment') as name, coalesce(s.weight, %s) as weight,
                      count(*) as insights, sum(i.severity) as severities
               from insights i left join segments s on s.id = i.segment_id where i.theme_id = %s group by s.id, s.name, s.weight""",
            (DEFAULT_SEGMENT_WEIGHT, theme_id)).fetchall()
        spread = conn.execute(
            "select severity, kind, sentiment, count(*) as n from insights where theme_id = %s group by severity, kind, sentiment", (theme_id,)).fetchall()
        sources = conn.execute(
            """select r.id as resource_id, r.title, count(distinct c.insight_id) as insights
               from citations c join insights i on i.id = c.insight_id join resources r on r.id = c.resource_id
               where i.theme_id = %s group by r.id, r.title order by insights desc, r.title""", (theme_id,)).fetchall()
        cohesion = conn.execute(
            """select avg(1 - (i.embedding <=> cen.v)) as cohesion from insights i,
                      (select avg(embedding) as v from insights where theme_id = %s) cen where i.theme_id = %s""",
            (theme_id, theme_id)).fetchone()["cohesion"]
    points = [{**p, "weight": float(p["weight"]), "points": float(p["weight"]) * p["severities"]} for p in parts]
    raw = sum(p["points"] for p in points)
    impact = float(theme["business_impact"])
    mentions = sum(p["insights"] for p in points)
    cohesion = None if cohesion is None else float(cohesion)
    from_sources, from_mentions, from_agreement = confidence_parts(len(sources), mentions, cohesion)
    return {
        "theme_id": theme["id"], "label": theme["label"], "business_impact": impact, "raw": round(raw, 2),
        "strongest_raw": round(raw * 100 / impact, 2) if impact > 0 else None,
        "segments": sorted(
            ({"segment_id": p["segment_id"], "name": p["name"], "weight": p["weight"], "insights": p["insights"],
              "points": round(p["points"], 2), "share": round(p["points"] / raw, 4) if raw else 0.0} for p in points),
            key=lambda p: -p["points"]),
        "severity": {str(level): sum(r["n"] for r in spread if r["severity"] == level) for level in range(1, 6)},
        "kinds": {k: sum(r["n"] for r in spread if r["kind"] == k) for k in ("pain_point", "feature_request")},
        "sentiment": {k: sum(r["n"] for r in spread if r["sentiment"] == k) for k in ("positive", "neutral", "negative")},
        "sources": sources[:5], "source_count": len(sources),
        "confidence": {"sources": len(sources), "mentions": mentions, "cohesion": cohesion,
                       "sources_points": round(from_sources, 2), "mentions_points": round(from_mentions, 2),
                       "agreement_points": round(from_agreement, 2), "score": clamp_score(from_sources + from_mentions + from_agreement)},
    }


# ---------------------------------------------------------------- resource viewer

@router.get("/resources/{resource_id}", response_model=ResourceDetailOut)
def get_resource(resource_id: UUID, user: AuthUser = Depends(current_user)):
    """A resource's text with every quote to highlight in it, coloured by theme."""
    with user_tx(user.id) as conn:
        resource = conn.execute(
            """select r.id, r.campaign_id, r.title, r.source_type, r.source_url, r.language, r.status, r.content,
                      r.summary, r.pii_redacted, r.pii_note, r.segment_id, s.name as segment, r.analyzed_at, r.created_at
               from resources r left join segments s on s.id = r.segment_id where r.id = %s""",
            (resource_id,),
        ).fetchone()
        if resource is None:
            raise HTTPException(404, "Resource not found")
        highlights = conn.execute(
            """select c.id as citation_id, c.insight_id, c.start_offset, c.end_offset, c.text_snippet,
                      i.summary_text as insight, i.theme_id, t.label as theme, t.color_code as color
               from citations c join insights i on i.id = c.insight_id left join themes t on t.id = i.theme_id
               where c.resource_id = %s order by c.start_offset""",
            (resource_id,),
        ).fetchall()
    return {**resource, "highlights": highlights}


# ---------------------------------------------------------------- roadmap

Horizon = Literal["now", "next", "later"]


def score_field():
    return Field(None, ge=1, le=10)

ROADMAP_SELECT = """
    select r.id, r.campaign_id, r.theme_id, t.label as theme, t.color_code as color, r.insight_id, r.title,
           r.description, r.horizon, r.impact_score, r.confidence_score, r.ease_score, r.ice_score, r.created_at
    from roadmap_items r left join themes t on t.id = r.theme_id
"""


class RoadmapPatch(BaseModel):
    horizon: Horizon | None = None
    title: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = Field(None, min_length=1, max_length=2000)
    impact_score: int | None = score_field()
    confidence_score: int | None = score_field()
    ease_score: int | None = score_field()

    @field_validator("title")
    @classmethod
    def tidy_title(cls, value: str | None) -> str | None:
        return " ".join(value.split()) if value else value


@router.get("/campaigns/{campaign_id}/roadmap", response_model=list[RoadmapItemOut])
def list_roadmap(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """The board: every item with its ICE score, highest first. The client groups them by horizon."""
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        return conn.execute(ROADMAP_SELECT + " where r.campaign_id = %s order by r.ice_score desc, r.title", (campaign_id,)).fetchall()


@router.patch("/roadmap/{item_id}", response_model=RoadmapItemOut)
def update_roadmap_item(item_id: UUID, body: RoadmapPatch, user: AuthUser = Depends(current_user)):
    """Move a card or correct a score. ICE is recomputed by the database."""
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "Nothing to change")
    if any(value is None for value in changes.values()):
        raise HTTPException(422, "Fields cannot be set to null")
    sets = ", ".join(f"{column} = %s" for column in changes)  # column names come from the model, never from the client
    with user_tx(user.id) as conn:
        row = conn.execute(f"update roadmap_items set {sets} where id = %s returning id", (*changes.values(), item_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Roadmap item not found")
        return conn.execute(ROADMAP_SELECT + " where r.id = %s", (item_id,)).fetchone()


def call_llm(messages: list[dict], language: str | None = None) -> Completion:
    """The model call for rewording cards (English, structured output); tests replace this."""
    return complete(messages, chain_for(language or "en"), max_tokens=2000)


@router.post("/campaigns/{campaign_id}/roadmap/reword", response_model=list[RoadmapItemOut])
def reword_roadmap(campaign_id: UUID, user: AuthUser = Depends(limited("prd"))):
    """Rewrite the title and description of cards still named after their theme, as work on the user's own product.

    A card whose title differs from its theme's label was edited by a person (or already reworded), so it is left
    alone; scores and columns never change. Owners and PMs only.
    """
    with user_tx(user.id) as conn:
        require_campaign_manager(conn, campaign_id, user.id, "reword roadmap cards")
        context = product_context(conn, campaign_id)
        untouched = conn.execute(
            "select r.id, t.id as theme_id, t.label, t.description from roadmap_items r join themes t on t.id = r.theme_id "
            "where r.campaign_id = %s and r.title = t.label", (campaign_id,)).fetchall()
    if untouched:
        themes = [{"id": str(r["theme_id"]), "label": r["label"], "description": r["description"]} for r in untouched]

        def record(completion: Completion) -> None:
            with user_tx(user.id) as conn:
                record_completion(conn, campaign_id, "roadmap_plan", completion)

        try:
            planned = plan_items(call_llm, themes, context, record)
        except AllProvidersFailed as exc:
            raise HTTPException(502, "The card writer is unavailable right now. Try again shortly.") from exc
        except ValueError as exc:
            raise HTTPException(502, "The card writer returned something unusable. Try again.") from exc
        with user_tx(user.id) as conn:
            for r in untouched:
                plan = planned.get(str(r["theme_id"]))
                if plan and plan["title"]:
                    conn.execute(
                        "update roadmap_items set title = %s, description = coalesce(%s, description) where id = %s and title = %s",
                        (plan["title"], plan["description"], r["id"], r["label"]))
    with user_tx(user.id) as conn:
        return conn.execute(ROADMAP_SELECT + " where r.campaign_id = %s order by r.ice_score desc, r.title", (campaign_id,)).fetchall()


# ---------------------------------------------------------------- dashboard

@router.get("/campaigns/{campaign_id}/overview", response_model=OverviewOut)
def overview(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """Everything the dashboard shows in one call."""
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        resource_counts = {r["status"]: r["n"] for r in conn.execute(
            "select status, count(*) as n from resources where campaign_id = %s group by status", (campaign_id,)).fetchall()}
        waiting = conn.execute(
            "select count(*) as n from resources where campaign_id = %s and status = 'approved' and analyzed_at is null",
            (campaign_id,)).fetchone()["n"]
        sentiment = {r["sentiment"]: r["n"] for r in conn.execute(
            "select sentiment, count(*) as n from insights where campaign_id = %s group by sentiment", (campaign_id,)).fetchall()}
        top_themes = conn.execute(
            "select id, label, color_code as color, frequency, business_impact from themes where campaign_id = %s "
            "order by business_impact desc, frequency desc limit %s", (campaign_id, TOP_THEMES)).fetchall()
        totals = conn.execute(
            """select (select count(*) from insights where campaign_id = %(c)s) as insights,
                      (select count(*) from themes where campaign_id = %(c)s) as themes,
                      (select count(*) from roadmap_items where campaign_id = %(c)s) as roadmap_items,
                      (select count(*) from segments where campaign_id = %(c)s) as segments""", {"c": campaign_id}).fetchone()
        trend = conn.execute(
            """select table_name, count(*) filter (where created_at >= now() - make_interval(days => %(d)s)) as current,
                      count(*) filter (where created_at < now() - make_interval(days => %(d)s)
                                         and created_at >= now() - make_interval(days => 2 * %(d)s)) as previous
               from (select 'resources' as table_name, created_at from resources where campaign_id = %(c)s
                     union all select 'insights', created_at from insights where campaign_id = %(c)s
                     union all select 'themes', created_at from themes where campaign_id = %(c)s) t
               group by table_name""", {"c": campaign_id, "d": TREND_DAYS}).fetchall()
        recent = conn.execute(
            "select r.id, r.title, r.source_type, r.status, r.language, r.created_at, "
            "(select count(distinct c.insight_id) from citations c where c.resource_id = r.id) as insights_found "
            "from resources r where r.campaign_id = %s order by r.created_at desc limit %s", (campaign_id, RECENT)).fetchall()
        flags = conn.execute(
            """select count(*) filter (where severity >= 4) as critical,
                      count(*) filter (where kind = 'feature_request') as feature_requests,
                      extract(epoch from (now() - min(created_at))) / 86400 as days_of_data
               from insights where campaign_id = %s""", (campaign_id,)).fetchone()
        shares = conn.execute(
            """select coalesce(s.name, 'No segment') as name, count(*) as insights
               from insights i left join segments s on s.id = i.segment_id where i.campaign_id = %s
               group by 1 order by insights desc, name""", (campaign_id,)).fetchall()
        weeks = conn.execute(
            """select to_char(date_trunc('week', created_at at time zone 'utc'), 'YYYY-MM-DD') as week, count(*) as insights
               from insights where campaign_id = %s and created_at >= date_trunc('week', now() at time zone 'utc') - make_interval(weeks => %s)
               group by 1""", (campaign_id, WEEKS_SHOWN - 1)).fetchall()
        windows = conn.execute(
            """select t.id as theme_id, t.label, floor(extract(epoch from (now() - i.created_at)) / 604800)::int as w,
                      count(*) as n, sum(i.severity) as severity_sum
               from insights i join themes t on t.id = i.theme_id
               where i.campaign_id = %s and i.created_at >= now() - make_interval(weeks => %s)
               group by t.id, t.label, w""", (campaign_id, anomalies.MAX_HISTORY_WEEKS + 1)).fetchall()
        last_run = conn.execute(
            """select run_id, min(created_at) as started_at,
                      (array_agg(status order by created_at desc) filter (where node = %s))[1] as run_status,
                      extract(epoch from (now() - max(created_at))) / 60 as idle_minutes
               from agent_runs where campaign_id = %s group by run_id order by min(created_at) desc limit 1""",
            (RUN_NODE, campaign_id)).fetchone()
        telemetry = conn.execute(
            """select model_used, count(*) as calls, coalesce(sum(tokens_processed), 0) as tokens,
                      count(fallback_from) as fallbacks
               from telemetry_logs where campaign_id = %s group by model_used order by calls desc""", (campaign_id,)).fetchall()
    days_of_data = float(flags["days_of_data"] or 0)
    by_theme: dict[str, dict] = {}
    for row in windows:
        entry = by_theme.setdefault(str(row["theme_id"]), {"label": row["label"], "counts": {}, "sev": {}})
        entry["counts"][row["w"]] = row["n"]
        entry["sev"][row["w"]] = float(row["severity_sum"])
    flagged = anomalies.find([anomalies.ThemeWeeks(tid, e["label"], e["counts"], e["sev"]) for tid, e in by_theme.items()], days_of_data)
    this_monday = datetime.now(timezone.utc).date() - timedelta(days=datetime.now(timezone.utc).weekday())
    per_week = {w["week"]: w["insights"] for w in weeks}
    weekly = [{"week": (day := (this_monday - timedelta(weeks=back)).isoformat()), "insights": per_week.get(day, 0)} for back in range(WEEKS_SHOWN - 1, -1, -1)]
    return {
        "critical": flags["critical"], "feature_requests": flags["feature_requests"],
        "top_segment": next((s for s in shares if s["name"] != "No segment"), None),
        "segment_shares": shares, "weekly": weekly, "anomalies": flagged,
        "enough_history": anomalies.history_weeks(days_of_data) >= anomalies.MIN_HISTORY_WEEKS,
        "resources": {"total": sum(resource_counts.values()), "staged": resource_counts.get("staged", 0),
                      "approved": resource_counts.get("approved", 0), "rejected": resource_counts.get("rejected", 0),
                      "waiting_for_analysis": waiting},
        **totals,
        "sentiment": {s: sentiment.get(s, 0) for s in ("positive", "neutral", "negative")},
        # How many were added in the last TREND_DAYS days against the TREND_DAYS before, so KPI cards can show % change.
        "trend": {"days": TREND_DAYS, **{name: {"current": 0, "previous": 0} for name in ("resources", "insights", "themes")},
                  **{t["table_name"]: {"current": t["current"], "previous": t["previous"]} for t in trend}},
        "top_themes": top_themes,
        "recent_resources": recent,
        "last_run": None if last_run is None else {
            "run_id": last_run["run_id"], "started_at": last_run["started_at"],
            "status": _status(last_run["run_status"], float(last_run["idle_minutes"]))},
        "telemetry": {
            "calls": sum(t["calls"] for t in telemetry), "tokens": sum(t["tokens"] for t in telemetry),
            "fallbacks": sum(t["fallbacks"] for t in telemetry), "by_model": telemetry},
    }
