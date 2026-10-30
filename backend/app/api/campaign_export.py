"""A copy of a campaign's results as one JSON file, to keep before deleting it.

It holds what the analysis produced and where it came from: the segments, a list of the sources (without their full
text, which is the user's own upload), the themes, every pain point with its quotes, the roadmap and the PRDs. Any
member of the workspace may download it, as they may read all of it already.
"""

import re
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from app.api.common import require_campaign
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx

router = APIRouter(prefix="/api/v1", tags=["export"])

INSIGHTS_SQL = """
    select i.summary_text as pain_point, i.kind, i.sentiment, i.severity, i.use_case, t.label as theme, s.name as segment, i.created_at,
           coalesce((select json_agg(json_build_object('quote', c.text_snippet, 'source', r.title) order by c.start_offset)
                     from citations c join resources r on r.id = c.resource_id where c.insight_id = i.id), '[]'::json) as quotes
    from insights i left join themes t on t.id = i.theme_id left join segments s on s.id = i.segment_id
    where i.campaign_id = %s order by i.created_at, i.id"""


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "campaign"


@router.get("/campaigns/{campaign_id}/export")
def export_campaign(campaign_id: UUID, user: AuthUser = Depends(current_user)):
    """The campaign's results as a downloadable JSON file."""
    require_campaign(user.id, campaign_id)
    with user_tx(user.id) as conn:
        campaign = conn.execute("select name, goal, created_at from campaigns where id = %s", (campaign_id,)).fetchone()
        data = {
            "exported_at": datetime.now(timezone.utc),
            "about": "A copy of this campaign's results from Synapsed. The full text of uploaded sources is not included; keep your own originals.",
            "campaign": campaign,
            "segments": conn.execute("select name, tier, weight, description from segments where campaign_id = %s order by weight desc, name", (campaign_id,)).fetchall(),
            "sources": conn.execute(
                """select title, source_type, source_url, status, language, summary, length(content) as characters, analyzed_at, created_at
                   from resources where campaign_id = %s order by created_at, id""", (campaign_id,)).fetchall(),
            "themes": conn.execute("select label, description, frequency, business_impact from themes where campaign_id = %s order by business_impact desc, label", (campaign_id,)).fetchall(),
            "pain_points": conn.execute(INSIGHTS_SQL, (campaign_id,)).fetchall(),
            "roadmap": conn.execute(
                """select r.title, r.description, r.horizon, r.impact_score, r.confidence_score, r.ease_score, r.ice_score, t.label as theme
                   from roadmap_items r left join themes t on t.id = r.theme_id where r.campaign_id = %s order by r.ice_score desc, r.title""", (campaign_id,)).fetchall(),
            "prds": conn.execute(
                """select r.title as roadmap_item, p.markdown, p.jira_issue_key, p.notion_url, p.created_at
                   from prds p join roadmap_items r on r.id = p.roadmap_item_id where r.campaign_id = %s order by p.created_at""", (campaign_id,)).fetchall(),
        }
    data["counts"] = {k: len(data[k]) for k in ("segments", "sources", "themes", "pain_points", "roadmap", "prds")}
    return JSONResponse(jsonable_encoder(data), headers={"Content-Disposition": f'attachment; filename="{_slug(campaign["name"])}-export.json"'})
