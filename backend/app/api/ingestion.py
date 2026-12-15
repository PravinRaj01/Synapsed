import json
import logging
import mimetypes
import uuid
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor
from pathlib import PurePath
from typing import Literal
from uuid import UUID

import numpy as np
import psycopg
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pgvector import Vector
from pydantic import BaseModel, Field

from ai_pipeline import own_model
from ai_pipeline.analysis.theme_nodes import refresh_scores
from ai_pipeline.embedder import embed_texts
from ai_pipeline.providers import failure_message
from app.api.common import CONTRIBUTOR_ROLES, require_campaign_manager, require_campaign_role, require_campaign_roles, require_role_for_row
from app.core import storage
from app.core.rate_limit import limited
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import user_tx
from app.ingestion import community, parsers, web
from app.ingestion.chunking import chunk_text
from app.ingestion.parsers import IngestError, ToolMissing
from app.ingestion.quality import CANDIDATE_MEAN_SIMILARITY, COPIED_SHARE, MAX_CANDIDATES, PASSAGE_MATCH_SIMILARITY, source_quality
from app.ingestion.pipeline import Prepared, parse_upload, prepare, resolve_source_type

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["ingestion"])


class IngestedResource(BaseModel):
    id: UUID
    title: str
    status: str
    duplicate: bool
    chars: int
    language: str | None
    redactions: dict[str, int]
    pii_notice: str | None = None  # set when names may remain; review before approving


class IngestResponse(BaseModel):
    resources: list[IngestedResource]
    duplicates: int


UPLOAD_URL_SECONDS = 900


class UploadRequest(BaseModel):
    campaign_id: UUID
    filename: str = Field(min_length=1, max_length=255)
    size: int = Field(ge=1)


class UploadTicket(BaseModel):
    key: str  # send this back to /ingest/stored after the PUT
    url: str  # PUT the raw file bytes here (no auth header, no multipart)
    expires_in: int
    max_bytes: int


class StoredIngestRequest(BaseModel):
    campaign_id: UUID
    key: str = Field(min_length=1, max_length=600)
    source_type: str | None = None
    text_column: str | None = None
    segment_column: str | None = None
    date_column: str | None = None  # when each row was written: the forecast and trends count it then, not at upload
    segment_id: UUID | None = None  # the customer segment this source comes from


class ResearchRequest(BaseModel):
    campaign_id: UUID
    query: str = Field(min_length=3, max_length=200)
    max_results: int = Field(5, ge=1, le=10)
    segment_id: UUID | None = None


class ResearchResult(BaseModel):
    url: str
    title: str
    resource: IngestedResource | None = None
    skipped: str | None = None


def _insert_resource(
    conn: psycopg.Connection, *, campaign_id: UUID, title: str, source_type: str,
    prepared: Prepared, segment_id: UUID | None = None, source_url: str | None = None,
    storage_path: str | None = None, summary: str | None = None,
) -> IngestedResource:
    """Insert a staged resource, or report the existing one when the content is a duplicate."""
    row = conn.execute(
        """insert into resources (campaign_id, title, source_type, source_url, storage_path, content,
                                  summary, language, segment_id, content_hash, pii_redacted, pii_note)
           values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           on conflict (campaign_id, content_hash) do nothing
           returning id, status""",
        (campaign_id, title, source_type, source_url, storage_path, prepared.text, summary,
         prepared.language, segment_id, prepared.hash, prepared.pii_redacted, prepared.pii_note),
    ).fetchone()
    duplicate = row is None
    if duplicate:
        row = conn.execute(
            "select id, status from resources where campaign_id = %s and content_hash = %s",
            (campaign_id, prepared.hash),
        ).fetchone()
    return IngestedResource(
        id=row["id"], title=title, status=row["status"], duplicate=duplicate,
        chars=len(prepared.text), language=prepared.language, redactions=prepared.redactions,
        pii_notice=prepared.pii_note,
    )


def check_segment(user_id: UUID, campaign_id: UUID, segment_id: UUID | None) -> None:
    """422 unless the segment belongs to the campaign (RLS already hides other users' segments)."""
    if segment_id is None:
        return
    with user_tx(user_id) as conn:
        if not conn.execute("select 1 from segments where id = %s and campaign_id = %s", (segment_id, campaign_id)).fetchone():
            raise HTTPException(422, "That segment is not part of this campaign")


def _segment_ids(conn: psycopg.Connection, campaign_id: UUID) -> dict[str, UUID]:
    rows = conn.execute("select id, name from segments where campaign_id = %s", (campaign_id,)).fetchall()
    return {r["name"].lower(): r["id"] for r in rows}


def _stage(
    user: AuthUser, campaign_id: UUID, data: bytes, filename: str, key: str, source_type: str | None,
    text_column: str | None, segment_column: str | None, *, already_stored: bool, default_segment: UUID | None = None,
    date_column: str | None = None,
) -> IngestResponse:
    """Parse, scrub and stage a file's content; keep the file in storage unless nothing new came of it.

    `default_segment` tags every source from the file; a row's own value in the segment column wins over it.
    """
    own_model.use_for_campaign(user.id, campaign_id)  # images and recordings are read by the workspace's own model, if it has one
    try:
        kind = parsers.detect_kind(filename)
        resolve_source_type(kind, source_type)  # refuse a type this file can't have before any parsing
        items = parse_upload(data, filename, kind, text_column, segment_column, date_column)
        stype = resolve_source_type(kind, source_type, items)
        prepared = [(item, prepare(item.text)) for item in items]
    except ToolMissing as exc:
        raise HTTPException(503, str(exc)) from exc
    except IngestError as exc:
        if already_stored:
            storage.delete_object(key)  # the user cannot use this file as it is
        raise HTTPException(422, str(exc)) from exc

    if not already_stored:
        storage.upload_bytes(key, data, mimetypes.guess_type(filename)[0] or "application/octet-stream")

    results: list[IngestedResource] = []
    with user_tx(user.id) as conn:
        segments = _segment_ids(conn, campaign_id)
        for item, prep in prepared:
            segment_id = (segments.get(item.segment.lower()) if item.segment else None) or default_segment
            results.append(
                _insert_resource(
                    conn, campaign_id=campaign_id, title=item.title, source_type=stype, prepared=prep,
                    segment_id=segment_id, storage_path=key, summary=web.summarize(prep.text),
                )
            )
    duplicates = sum(r.duplicate for r in results)
    if duplicates == len(results):  # nothing new was stored, so drop the orphaned upload
        storage.delete_object(key)
    return IngestResponse(resources=results, duplicates=duplicates)


@router.post("/ingest", response_model=IngestResponse)
def ingest(
    campaign_id: UUID = Form(...),
    file: UploadFile = File(...),
    source_type: str | None = Form(None),
    text_column: str | None = Form(None),
    segment_column: str | None = Form(None),
    date_column: str | None = Form(None),
    segment_id: UUID | None = Form(None),
    user: AuthUser = Depends(limited("ingest")),
) -> IngestResponse:
    """Parse, scrub and stage an uploaded file. Nothing is embedded until it is approved.

    The body must fit the host's request limit (4.5 MB on Vercel); larger files use /uploads.
    """
    max_bytes = get_settings().max_upload_mb * 1024 * 1024
    require_campaign_role(user.id, campaign_id, CONTRIBUTOR_ROLES, "add sources")
    check_segment(user.id, campaign_id, segment_id)

    data = file.file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(413, f"File is larger than {get_settings().max_upload_mb} MB")
    filename = PurePath(file.filename or "upload").name
    key = f"{campaign_id}/{uuid.uuid4().hex}/{filename}"
    return _stage(user, campaign_id, data, filename, key, source_type, text_column, segment_column,
                  already_stored=False, default_segment=segment_id, date_column=date_column)


@router.post("/uploads", response_model=UploadTicket)
def create_upload(req: UploadRequest, user: AuthUser = Depends(current_user)) -> UploadTicket:
    """Check a file before it is sent, and return a presigned URL the browser can PUT it to."""
    max_bytes = get_settings().max_upload_mb * 1024 * 1024
    require_campaign_role(user.id, req.campaign_id, CONTRIBUTOR_ROLES, "add sources")
    filename = PurePath(req.filename).name
    try:
        parsers.detect_kind(filename)
    except IngestError as exc:
        raise HTTPException(422, str(exc)) from exc
    if req.size > max_bytes:
        raise HTTPException(413, f"File is larger than {get_settings().max_upload_mb} MB")
    key = f"{req.campaign_id}/{uuid.uuid4().hex}/{filename}"
    return UploadTicket(
        key=key, url=storage.presigned_url(key, UPLOAD_URL_SECONDS, "put_object"),
        expires_in=UPLOAD_URL_SECONDS, max_bytes=max_bytes,
    )


@router.post("/ingest/stored", response_model=IngestResponse)
def ingest_stored(req: StoredIngestRequest, user: AuthUser = Depends(limited("ingest"))) -> IngestResponse:
    """Stage a file the browser already uploaded to the key from /uploads."""
    max_bytes = get_settings().max_upload_mb * 1024 * 1024
    require_campaign_role(user.id, req.campaign_id, CONTRIBUTOR_ROLES, "add sources")
    check_segment(user.id, req.campaign_id, req.segment_id)
    if not req.key.startswith(f"{req.campaign_id}/") or ".." in req.key:
        raise HTTPException(403, "That upload does not belong to this campaign")
    size = storage.object_size(req.key)
    if size is None:
        raise HTTPException(404, "No uploaded file found for that key. Upload it first.")
    if size > max_bytes:
        storage.delete_object(req.key)
        raise HTTPException(413, f"File is larger than {get_settings().max_upload_mb} MB")
    filename = PurePath(req.key).name
    return _stage(user, req.campaign_id, storage.download_bytes(req.key), filename, req.key,
                  req.source_type, req.text_column, req.segment_column, already_stored=True,
                  default_segment=req.segment_id, date_column=req.date_column)


class ResourceListItem(BaseModel):
    id: UUID
    title: str
    source_type: str
    source_url: str | None
    language: str | None
    status: Literal["staged", "approved", "rejected"]
    pii_redacted: bool
    pii_note: str | None
    summary: str | None
    created_at: datetime
    chars: int
    segment_id: UUID | None
    segment: str | None
    analyzed_at: datetime | None
    chunk_count: int
    duplicate_of: UUID | None
    duplicate_title: str | None
    similarity: float | None
    quality: int  # 0-100
    quality_notes: list[str]  # what lowered it


class ApprovedOut(BaseModel):
    id: UUID
    status: Literal["approved"]
    chunks: int


class RejectedOut(BaseModel):
    id: UUID
    status: Literal["rejected"]


@router.get("/resources", response_model=list[ResourceListItem])
def list_resources(campaign_id: UUID, status: str | None = None, user: AuthUser = Depends(current_user)):
    with user_tx(user.id) as conn:
        rows = conn.execute(
            """select r.id, r.title, r.source_type, r.source_url, r.language, r.status,
                      r.pii_redacted, r.pii_note, r.summary, r.created_at, length(r.content) as chars,
                      r.segment_id, s.name as segment, r.analyzed_at,
                      (select count(*) from resource_chunks c where c.resource_id = r.id) as chunk_count,
                      r.duplicate_of, d.title as duplicate_title, r.similarity,
                      (select count(distinct ci.insight_id) from citations ci where ci.resource_id = r.id) as insight_count
               from resources r left join segments s on s.id = r.segment_id
                    left join resources d on d.id = r.duplicate_of
               where r.campaign_id = %s and (%s::text is null or r.status = %s)
               order by r.created_at desc limit 500""",
            (campaign_id, status, status),
        ).fetchall()
    out = []
    for row in rows:
        quality = source_quality(chars=row["chars"], pii_note=bool(row["pii_note"]), duplicate=row["duplicate_of"] is not None,
                                 analysed=row["analyzed_at"] is not None, insights=row.pop("insight_count"))
        out.append({**row, "quality": quality.score, "quality_notes": quality.notes})
    return out


def _passage_overlap(mine: list[list[float]], theirs: list[list[float]]) -> float:
    """The larger of two shares: the passages of one source that have a twin in the other, and the other way round."""
    a, b = np.asarray(mine, dtype=float), np.asarray(theirs, dtype=float)
    a = a / np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-12)
    b = b / np.maximum(np.linalg.norm(b, axis=1, keepdims=True), 1e-12)
    closest = a @ b.T  # cosine of every passage of one with every passage of the other
    return float(max((closest.max(axis=1) >= PASSAGE_MATCH_SIMILARITY).mean(), (closest.max(axis=0) >= PASSAGE_MATCH_SIMILARITY).mean()))


def _near_duplicate(conn, campaign_id, resource_id, vectors) -> tuple[UUID, float] | None:
    """The approved source in this campaign that most of this one's passages are copied from (or that is mostly copied from this one), with the
    share of passages that match. A few close candidates are picked by their mean vectors; each is then compared passage by passage."""
    if not vectors:
        return None
    mean = [sum(column) / len(vectors) for column in zip(*vectors)]
    candidates = conn.execute(
        """select c.resource_id, 1 - (avg(c.embedding) <=> %s) as similarity
           from resource_chunks c join resources r on r.id = c.resource_id
           where r.campaign_id = %s and r.status = 'approved' and r.id <> %s
           group by c.resource_id order by 2 desc limit %s""",
        (Vector(mean), campaign_id, resource_id, MAX_CANDIDATES),
    ).fetchall()
    best: tuple[UUID, float] | None = None
    for candidate in candidates:
        if candidate["similarity"] < CANDIDATE_MEAN_SIMILARITY:
            break  # ordered: the rest are further away still
        theirs = [json.loads(r["v"]) for r in conn.execute("select embedding::text as v from resource_chunks where resource_id = %s", (candidate["resource_id"],)).fetchall()]
        share = _passage_overlap(vectors, theirs) if theirs else 0.0
        if share >= COPIED_SHARE and (best is None or share > best[1]):
            best = (candidate["resource_id"], round(share, 4))
    return best


@router.post("/resources/{resource_id}/approve", response_model=ApprovedOut)
def approve_resource(resource_id: UUID, user: AuthUser = Depends(limited("approve"))):
    """Chunk and embed a staged resource, then mark it approved so agents and chat can use it."""
    require_role_for_row(user.id, "select campaign_id from resources where id = %s", (resource_id,), CONTRIBUTOR_ROLES, "approve a source", "Resource not found")
    with user_tx(user.id) as conn:
        row = conn.execute("select status, content, campaign_id from resources where id = %s", (resource_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Resource not found")
    if row["status"] != "staged":
        raise HTTPException(409, f"Resource is already {row['status']}")

    own_model.use_for_campaign(user.id, row["campaign_id"])
    chunks = chunk_text(row["content"])
    try:  # embed outside any transaction: the API call can take a while
        vectors = embed_texts([c.content for c in chunks])
    except Exception as exc:
        raise HTTPException(502, failure_message(exc, "The embedding service is unavailable. Try again shortly.")) from exc

    with user_tx(user.id) as conn:
        updated = conn.execute(
            "update resources set status = 'approved' where id = %s and status = 'staged' returning id",
            (resource_id,),
        ).fetchone()
        if updated is None:
            raise HTTPException(409, "Resource changed while it was being embedded")
        twin = _near_duplicate(conn, row["campaign_id"], resource_id, vectors)
        if twin:
            conn.execute("update resources set duplicate_of = %s, similarity = %s where id = %s", (twin[0], twin[1], resource_id))
        with conn.cursor() as cur:
            cur.executemany(
                """insert into resource_chunks (resource_id, chunk_index, content, start_offset, end_offset, embedding)
                   values (%s, %s, %s, %s, %s, %s)""",
                [(resource_id, c.index, c.content, c.start, c.end, Vector(v)) for c, v in zip(chunks, vectors)],
            )
    return {"id": resource_id, "status": "approved", "chunks": len(chunks)}


@router.post("/resources/{resource_id}/reject", response_model=RejectedOut)
def reject_resource(resource_id: UUID, user: AuthUser = Depends(current_user)):
    require_role_for_row(user.id, "select campaign_id from resources where id = %s", (resource_id,), CONTRIBUTOR_ROLES, "reject a source", "No staged resource with that id")
    with user_tx(user.id) as conn:
        row = conn.execute(
            "update resources set status = 'rejected' where id = %s and status = 'staged' returning id",
            (resource_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "No staged resource with that id")
    return {"id": resource_id, "status": "rejected"}


class RestoredOut(BaseModel):
    id: UUID
    status: Literal["staged"]


@router.post("/resources/{resource_id}/restore", response_model=RestoredOut)
def restore_resource(resource_id: UUID, user: AuthUser = Depends(current_user)):
    """Put a rejected source back to awaiting approval, for a reject made by mistake."""
    require_role_for_row(user.id, "select campaign_id from resources where id = %s", (resource_id,), CONTRIBUTOR_ROLES, "restore a source", "No rejected resource with that id")
    with user_tx(user.id) as conn:
        row = conn.execute(
            "update resources set status = 'staged' where id = %s and status = 'rejected' returning id",
            (resource_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "No rejected resource with that id")
    return {"id": resource_id, "status": "staged"}


@router.delete("/resources/{resource_id}", status_code=204)
def delete_resource(resource_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Delete a source nothing has been read from yet (awaiting approval, rejected, or approved but not analysed).

    Its passages go with it, and its stored file is removed, so the same file can be uploaded again. An analysed
    source is refused: pain points quote it, so it has to be analysed again (which removes them) first.
    """
    with user_tx(user.id) as conn:
        row = conn.execute(
            """select campaign_id, storage_path,
                      analyzed_at is not null or exists (select 1 from citations c where c.resource_id = r.id) as read
               from resources r where id = %s for update of r""",  # locked: an analysis can't mark it read between this check and the delete
            (resource_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "Resource not found")
        require_campaign_roles(conn, row["campaign_id"], user.id, CONTRIBUTOR_ROLES, "delete a source")
        if row["read"]:
            raise HTTPException(409, "This source has been analysed and pain points quote it, so it can't be deleted. Analyse it again first to remove them.")
        key = row["storage_path"]
        still_used = key and conn.execute(
            "select 1 from resources where storage_path = %s and id <> %s limit 1", (key, resource_id)
        ).fetchone()
        conn.execute("delete from resources where id = %s", (resource_id,))
    if key and not still_used:  # a spreadsheet split by segment shares one file between its sources
        try:
            storage.delete_object(key)
        except Exception:
            logger.warning("Could not delete stored file %s", key, exc_info=True)


class ReanalysedOut(BaseModel):
    id: UUID
    removed_insights: int


@router.post("/resources/{resource_id}/reanalyse", response_model=ReanalysedOut)
def reanalyse_resource(resource_id: UUID, user: AuthUser = Depends(current_user)):
    """Forget what was read from one source so the next analysis reads it again, and recalculate the scores.

    The pain points quoted from it are removed (a pain point quoting several sources goes too, and comes back from
    the others on the next run only if they are read again). Only an owner or PM may do this.
    """
    with user_tx(user.id) as conn:
        row = conn.execute("select campaign_id, status from resources where id = %s", (resource_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "Resource not found")
        require_campaign_manager(conn, row["campaign_id"], user.id, "analyse a source again")
        if row["status"] != "approved":
            raise HTTPException(409, "Only an approved source can be analysed again")
        removed = conn.execute(
            "delete from insights where id in (select insight_id from citations where resource_id = %s)", (resource_id,)
        ).rowcount
        conn.execute("update resources set analyzed_at = null where id = %s", (resource_id,))
        refresh_scores(conn, row["campaign_id"])
    return {"id": resource_id, "removed_insights": removed}


@router.post("/research", response_model=list[ResearchResult])
def research(req: ResearchRequest, user: AuthUser = Depends(limited("research"))) -> list[ResearchResult]:
    """Search the web and stage readable results. The PM approves what is worth keeping."""
    require_campaign_role(user.id, req.campaign_id, CONTRIBUTOR_ROLES, "add sources")
    check_segment(user.id, req.campaign_id, req.segment_id)
    try:
        hits = web.search_web(req.query, req.max_results)
    except Exception as exc:
        raise HTTPException(502, "Web search is unavailable. Try again shortly.") from exc

    with ThreadPoolExecutor(max_workers=4) as pool:
        pages = list(pool.map(lambda h: web.fetch_page(h.url), hits))

    results: list[ResearchResult] = []
    with user_tx(user.id) as conn:
        for hit, page in zip(hits, pages):
            if page is None:
                results.append(ResearchResult(url=hit.url, title=hit.title, skipped="could not be read"))
                continue
            try:
                prep = prepare(page.text[:60_000])
            except IngestError:
                results.append(ResearchResult(url=hit.url, title=hit.title, skipped="no text"))
                continue
            resource = _insert_resource(
                conn, campaign_id=req.campaign_id, title=page.title, source_type="web_scrape",
                prepared=prep, source_url=page.url, summary=web.summarize(prep.text), segment_id=req.segment_id,
            )
            results.append(ResearchResult(url=page.url, title=page.title, resource=resource))
    return results


class CommunityRequest(BaseModel):
    campaign_id: UUID
    kind: Literal["hackernews", "github"]
    query: str = Field(min_length=3, max_length=200)  # words to search Hacker News for, or a GitHub repository as owner/name
    max_results: int = Field(5, ge=1, le=10)
    segment_id: UUID | None = None


@router.post("/research/community", response_model=list[ResearchResult])
def research_community(req: CommunityRequest, user: AuthUser = Depends(limited("research"))) -> list[ResearchResult]:
    """Stage Hacker News threads or GitHub issues as sources, like web research. The PM approves what is worth keeping."""
    require_campaign_role(user.id, req.campaign_id, CONTRIBUTOR_ROLES, "add sources")
    check_segment(user.id, req.campaign_id, req.segment_id)
    try:
        if req.kind == "hackernews":
            docs = community.hackernews(req.query, req.max_results)
        else:
            docs = community.github_issues(req.query, req.max_results, get_settings().github_token)
    except community.CommunityError as exc:
        raise HTTPException(502, str(exc)) from exc

    results: list[ResearchResult] = []
    with user_tx(user.id) as conn:
        for doc in docs:
            try:
                prep = prepare(doc.text[:60_000])
            except IngestError:
                results.append(ResearchResult(url=doc.url, title=doc.title, skipped="no text"))
                continue
            resource = _insert_resource(
                conn, campaign_id=req.campaign_id, title=doc.title, source_type="web_scrape",
                prepared=prep, source_url=doc.url, summary=web.summarize(prep.text), segment_id=req.segment_id,
            )
            results.append(ResearchResult(url=doc.url, title=doc.title, resource=resource))
    return results
