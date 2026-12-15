"""PRDs for roadmap items: generate, list, read, export as Markdown, delete, and send to Jira."""

import logging
import re
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from ai_pipeline import own_model
from ai_pipeline import prd as prd_logic
from ai_pipeline.context import product_context
from ai_pipeline.providers import AllProvidersFailed, Completion, chain_for, complete, failure_message
from ai_pipeline.telemetry import record_completion
from app.api.common import CONTRIBUTOR_ROLES, require_campaign_roles, require_manager, require_role_for_row
from app.api.integrations import mark_reconnect, ready_connection
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx
from app.core.rate_limit import limited
from app.integrations import jira

logger = logging.getLogger("synapsed.prds")

router = APIRouter(prefix="/api/v1", tags=["prds"])

ITEM_SQL = """
    select r.id, r.campaign_id, r.theme_id, r.title, r.description, r.horizon, r.impact_score, r.confidence_score,
           r.ease_score, r.ice_score from roadmap_items r where r.id = %s
"""


class UserStoryOut(BaseModel):
    as_a: str
    i_want: str
    so_that: str
    evidence: list[int]  # numbers of the evidence quotes that back the story


class PrdBodyOut(BaseModel):
    title: str
    context: str
    problem: str
    goals: list[str]
    user_stories: list[UserStoryOut]
    acceptance_criteria: list[str]
    out_of_scope: list[str]
    success_metrics: list[str]


class EvidenceOut(BaseModel):
    n: int
    insight_id: UUID
    summary: str
    severity: int
    sentiment: str
    segment: str | None
    quote: str
    resource_id: UUID
    resource_title: str
    start_offset: int
    end_offset: int


class StoredPrdOut(BaseModel):
    prd: PrdBodyOut
    evidence: list[EvidenceOut]


class PrdOut(BaseModel):
    id: UUID
    roadmap_item_id: UUID
    content: StoredPrdOut
    markdown: str
    jira_issue_key: str | None
    notion_url: str | None
    created_at: datetime


class PrdVersionOut(BaseModel):
    id: UUID
    roadmap_item_id: UUID
    title: str | None
    jira_issue_key: str | None
    notion_url: str | None
    created_at: datetime


class JiraIssueOut(BaseModel):
    jira_issue_key: str
    url: str


def call_llm(messages: list[dict]) -> Completion:
    """The model call for a PRD (English, structured output); tests replace this."""
    return complete(messages, chain_for("en"), max_tokens=2200)


def _filename(title: str) -> str:
    return (re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower() or "prd")[:60] + ".md"


@router.post("/roadmap/{item_id}/prd", status_code=201, response_model=PrdOut)
def generate_prd(item_id: UUID, user: AuthUser = Depends(limited("prd"))):
    """Write a PRD for the roadmap item from its theme's evidence. Each call stores a new version."""
    with user_tx(user.id) as conn:
        item = conn.execute(ITEM_SQL, (item_id,)).fetchone()
        if item is None:
            raise HTTPException(404, "Roadmap item not found")
        require_campaign_roles(conn, item["campaign_id"], user.id, CONTRIBUTOR_ROLES, "draft a PRD")
        own_model.use_for_campaign(user.id, item["campaign_id"], conn=conn)
        if item["theme_id"] is None:
            raise HTTPException(422, "This item has no theme, so there is no customer evidence to write a PRD from")
        theme = conn.execute("select label, description from themes where id = %s", (item["theme_id"],)).fetchone()
        evidence = prd_logic.gather_evidence(conn, item["theme_id"])
        context = product_context(conn, item["campaign_id"])
        segments = sorted({e["segment"] for e in evidence if e["segment"]})
        personas = [
            {"name": p["name"], "segment": p["segment"], "description": p["description"], "frustrations": (p["attributes"] or {}).get("frustrations", [])}
            for p in conn.execute(
                """select p.name, s.name as segment, p.description, p.attributes from personas p join segments s on s.id = p.segment_id
                   where p.campaign_id = %s and s.name = any(%s) order by s.name, p.name""", (item["campaign_id"], segments)).fetchall()
        ] if segments else []
    if not evidence:
        raise HTTPException(422, "This item has no cited evidence yet. Run an analysis first.")

    def record(completion: Completion) -> None:
        try:
            with user_tx(user.id) as conn:
                record_completion(conn, item["campaign_id"], "prd", completion)
        except Exception:
            logger.warning("Could not record telemetry", exc_info=True)

    try:
        content = prd_logic.generate(item, theme, evidence, call_llm, record, context, personas)
    except AllProvidersFailed as exc:
        logger.warning("PRD generation unavailable: %s", exc)
        raise HTTPException(502, failure_message(exc, "The PRD writer is unavailable right now. Try again shortly.")) from exc
    except ValueError as exc:
        logger.warning("PRD generation failed: %s", exc)
        raise HTTPException(502, "The PRD writer returned something unusable. Try again.") from exc

    markdown = prd_logic.render_markdown(content, evidence, item)
    with user_tx(user.id) as conn:
        row = conn.execute(
            "insert into prds (roadmap_item_id, content, markdown) values (%s, %s, %s) "
            "returning id, roadmap_item_id, content, markdown, jira_issue_key, notion_url, created_at",
            (item_id, Jsonb(prd_logic.to_stored(content, evidence)), markdown),
        ).fetchone()
    return row


@router.get("/roadmap/{item_id}/prds", response_model=list[PrdVersionOut])
def list_prds(item_id: UUID, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        if conn.execute("select 1 from roadmap_items where id = %s", (item_id,)).fetchone() is None:
            raise HTTPException(404, "Roadmap item not found")
        return conn.execute(
            "select id, roadmap_item_id, content->'prd'->>'title' as title, jira_issue_key, notion_url, created_at "
            "from prds where roadmap_item_id = %s order by created_at desc",
            (item_id,),
        ).fetchall()


def get_prd_row(user_id: UUID, prd_id: UUID) -> dict:
    """One PRD as the user sees it (404 if it is not theirs)."""
    with user_tx(user_id) as conn:
        row = conn.execute(
            "select id, roadmap_item_id, content, markdown, jira_issue_key, notion_url, created_at from prds where id = %s", (prd_id,)
        ).fetchone()
    if row is None:
        raise HTTPException(404, "PRD not found")
    return row


@router.get("/prds/{prd_id}", response_model=PrdOut)
def get_prd(prd_id: UUID, user: AuthUser = Depends(current_user)):
    return get_prd_row(user.id, prd_id)


@router.get("/prds/{prd_id}/markdown")
def export_markdown(prd_id: UUID, user: AuthUser = Depends(current_user)):
    """The PRD as a downloadable Markdown file."""
    row = get_prd_row(user.id, prd_id)
    return PlainTextResponse(
        row["markdown"], media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_filename(row["content"]["prd"]["title"])}"'},
    )


@router.delete("/prds/{prd_id}", status_code=204)
def delete_prd(prd_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    require_role_for_row(user.id, "select r.campaign_id from prds p join roadmap_items r on r.id = p.roadmap_item_id where p.id = %s", (prd_id,),
                         CONTRIBUTOR_ROLES, "delete a PRD", "PRD not found")
    with user_tx(user.id) as conn:
        row = conn.execute("delete from prds where id = %s returning id", (prd_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "PRD not found")


@router.post("/prds/{prd_id}/jira", response_model=JiraIssueOut)
def send_to_jira(prd_id: UUID, user: AuthUser = Depends(current_user)):
    """Create a Jira issue from the PRD in the workspace's own Jira. A PRD is sent once; its issue key is kept."""
    row = get_prd_row(user.id, prd_id)
    if row["jira_issue_key"]:
        raise HTTPException(409, f"This PRD was already sent to Jira as {row['jira_issue_key']}")
    with user_tx(user.id) as conn:
        workspace_id = conn.execute(
            "select c.workspace_id from roadmap_items r join campaigns c on c.id = r.campaign_id where r.id = %s",
            (row["roadmap_item_id"],)).fetchone()["workspace_id"]
        require_manager(conn, workspace_id, user.id, "send a PRD to Jira")
    connection, token = ready_connection(user.id, workspace_id)
    try:
        key, url = jira.create_issue(token, connection["cloud_id"], connection["site_url"], connection["project_key"],
                                     connection["issue_type"], row["content"]["prd"]["title"], row["markdown"])
    except jira.ReconnectNeeded as exc:
        mark_reconnect(user.id, workspace_id)
        raise HTTPException(409, "Reconnect Jira in Settings") from exc
    except jira.JiraError as exc:
        raise HTTPException(502, str(exc)) from exc
    with user_tx(user.id) as conn:
        conn.execute("update prds set jira_issue_key = %s where id = %s", (key, prd_id))
    return {"jira_issue_key": key, "url": url}
