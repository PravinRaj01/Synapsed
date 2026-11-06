"""Chat with the approved sources, and search across them."""

import logging
from dataclasses import asdict
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ai_pipeline import chat as chat_logic
from ai_pipeline.embedder import embed_texts
from ai_pipeline.providers import AllProvidersFailed, Completion, chain_for, complete
from ai_pipeline.retrieval import Hit, hybrid_search
from ai_pipeline.telemetry import record_completion
from app.api.common import require_campaign
from app.core.auth import AuthUser, current_user
from app.core.database import user_tx
from app.core.rate_limit import limited
from app.core.language import detect_language

logger = logging.getLogger("synapsed.chat")

router = APIRouter(prefix="/api/v1", tags=["chat"])

CONTEXT_CHUNKS = 6  # passages sent to the model
SNIPPET_CHARS = 300
MIN_CHARS_TO_DETECT_LANGUAGE = 60  # language detection on a short question is a coin toss ("Why does login fail?" reads as Welsh)


def question_language(question: str) -> str | None:
    """The question's language for choosing a provider chain, or None (the default chain) when too short to tell."""
    return detect_language(question) if len(question) >= MIN_CHARS_TO_DETECT_LANGUAGE else None


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    campaign_id: UUID
    question: str = Field(min_length=3, max_length=1000)
    source_ids: list[UUID] | None = Field(None, max_length=50)  # the context checklist; default: every approved source
    history: list[Turn] = Field(default_factory=list, max_length=12)
    persona_id: UUID | None = None  # ask one customer group: only the sources from that persona's segment are used


def embed_query(text: str) -> list[float]:
    """Embedding of a question; tests replace this."""
    return embed_texts([text], task_type="RETRIEVAL_QUERY")[0]


def call_llm(messages: list[dict], language: str | None) -> Completion:
    """The model call for a chat turn; tests replace this."""
    return complete(messages, chain_for(language), max_tokens=900)


def _retrieve(user_id: UUID, campaign_id: UUID, text: str, source_ids, limit: int) -> tuple[list[Hit], bool]:
    """The best passages, and whether the search had to run on keywords only (the question could not be embedded)."""
    try:
        vector = embed_query(text)
    except Exception as exc:
        # Keyword search needs no embedding: answer from exact-word matches instead of failing
        logger.warning("Query embedding failed, searching by keyword only: %s", exc)
        vector = None
    with user_tx(user_id) as conn:
        return hybrid_search(conn, campaign_id, text, vector, limit=limit, resource_ids=source_ids), vector is None


def _persona_sources(user_id: UUID, campaign_id: UUID, persona_id: UUID, checklist: list[UUID] | None) -> tuple[dict, list[UUID]]:
    """The persona and the approved sources of its segment (narrowed by the checklist when one was sent). May be empty."""
    with user_tx(user_id) as conn:
        row = conn.execute(
            """select p.name, p.segment_id, s.name as segment from personas p left join segments s on s.id = p.segment_id
               where p.id = %s and p.campaign_id = %s""", (persona_id, campaign_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Persona not found")
        if row["segment_id"] is None:
            raise HTTPException(422, "This persona is not linked to a customer segment, so there is nothing to answer from")
        ids = [r["id"] for r in conn.execute(
            "select id from resources where campaign_id = %s and segment_id = %s and status = 'approved'", (campaign_id, row["segment_id"])).fetchall()]
    if checklist:
        ids = [i for i in ids if i in set(checklist)]
    return {"name": row["name"], "segment": row["segment"]}, ids


def _describe(n: int, hit: Hit) -> dict:
    return {"n": n, "resource_id": hit.resource_id, "resource_title": hit.resource_title, "chunk_id": hit.chunk_id,
            "similarity": None if hit.similarity is None else round(hit.similarity, 3),
            "vector_rank": hit.vector_rank, "keyword_rank": hit.keyword_rank}


class RetrievedOut(BaseModel):
    n: int
    resource_id: UUID
    resource_title: str
    chunk_id: UUID
    similarity: float | None
    vector_rank: int | None
    keyword_rank: int | None


class CitationOut(BaseModel):
    n: int
    resource_id: UUID
    resource_title: str
    chunk_id: UUID
    start_offset: int
    end_offset: int
    snippet: str
    verified: bool  # the offsets point at the quoted words, not just the retrieved passage


class AskedGroupOut(BaseModel):
    persona: str
    segment: str


class ChatOut(BaseModel):
    asked: AskedGroupOut | None = None  # set when a persona was chosen: the answer comes only from that segment's sources
    answer: str | None
    refused: bool
    reason: str | None  # no_sources | not_in_sources | ungrounded | unreadable_reply
    message: str | None  # the plain refusal text to show when refused
    citations: list[CitationOut]
    retrieved: list[RetrievedOut]
    model: str | None
    tokens: int
    latency_ms: int  # the model calls behind this answer, added up (0 when none was made)
    fallbacks: list[str]  # models that failed before the one that answered, e.g. "groq-fast: HTTP 429"
    retried: bool  # the first reply could not be grounded, so the model was asked once more
    keyword_only: bool = False  # the question could not be embedded, so passages were found by exact words only


class SearchHitOut(BaseModel):
    chunk_id: UUID
    resource_id: UUID
    resource_title: str
    snippet: str
    start_offset: int
    end_offset: int
    score: float
    similarity: float | None
    matched_by: list[Literal["meaning", "keywords"]]


def _record(user_id, campaign_id, completion: Completion) -> None:
    try:
        with user_tx(user_id) as conn:
            record_completion(conn, campaign_id, "chat", completion)
    except Exception:
        logger.warning("Could not record telemetry", exc_info=True)


@router.post("/chat", response_model=ChatOut)
def chat(req: ChatRequest, user: AuthUser = Depends(limited("chat"))):
    """Answer from the approved sources with [n] citations, or refuse when they do not support an answer."""
    require_campaign(user.id, req.campaign_id)
    persona, source_ids = None, req.source_ids
    if req.persona_id:
        persona, source_ids = _persona_sources(user.id, req.campaign_id, req.persona_id, req.source_ids)
    refusal = chat_logic.persona_refusal(persona["segment"]) if persona else chat_logic.REFUSAL
    asked = {"persona": persona["name"], "segment": persona["segment"]} if persona else None
    hits, keyword_only = _retrieve(user.id, req.campaign_id, req.question, source_ids, CONTEXT_CHUNKS) if not (persona and not source_ids) else ([], False)
    base = {"asked": asked, "keyword_only": keyword_only, "retrieved": [_describe(n, h) for n, h in enumerate(hits, start=1)], "model": None, "tokens": 0, "latency_ms": 0, "fallbacks": [], "retried": False}
    if not hits:
        return {**base, "answer": None, "refused": True, "reason": "no_sources", "message": refusal, "citations": []}

    messages = chat_logic.build_messages(req.question, hits, [t.model_dump() for t in req.history], persona)
    try:
        completion = call_llm(messages, question_language(req.question))
    except AllProvidersFailed as exc:
        logger.warning("Chat unavailable: %s", exc)
        raise HTTPException(502, "The answer service is unavailable right now. Try again shortly.") from exc
    _record(user.id, req.campaign_id, completion)
    latency, fallbacks, retried = completion.latency_ms, list(completion.failed_before), False
    result = chat_logic.parse_answer(completion.text, hits)
    if result.reason == "ungrounded":
        # Models tidy up garbled speech-to-text when they quote it, so the quote is not found. One more try, asking for exact copies.
        retry = messages + [{"role": "assistant", "content": completion.text}, {"role": "user", "content": chat_logic.RETRY_NOTE}]
        try:
            again = call_llm(retry, question_language(req.question))
        except AllProvidersFailed:
            again = None
        if again is not None:
            _record(user.id, req.campaign_id, again)
            latency, retried = latency + again.latency_ms, True
            fallbacks += again.failed_before
            second = chat_logic.parse_answer(again.text, hits)
            if not second.refused:
                completion, result = again, second
    return {
        **base, "model": f"{completion.provider}:{completion.model}", "tokens": completion.total_tokens,
        "latency_ms": latency, "fallbacks": fallbacks, "retried": retried,
        "answer": result.answer, "refused": result.refused, "reason": result.reason,
        "message": refusal if result.refused else None,
        "citations": [asdict(c) for c in result.citations],
    }


@router.get("/search", response_model=list[SearchHitOut])
def search(
    campaign_id: UUID, q: str = Query(min_length=2, max_length=300), limit: int = Query(10, ge=1, le=20),
    source_ids: list[UUID] | None = Query(None, max_length=50), user: AuthUser = Depends(limited("search")),
):
    """Hybrid search over approved sources: passages that match by meaning or by exact words."""
    require_campaign(user.id, campaign_id)
    hits, _ = _retrieve(user.id, campaign_id, q, source_ids, limit)
    return [{
        "chunk_id": h.chunk_id, "resource_id": h.resource_id, "resource_title": h.resource_title,
        "snippet": h.content[:SNIPPET_CHARS], "start_offset": h.start_offset, "end_offset": h.end_offset,
        "score": round(h.score, 5), "similarity": None if h.similarity is None else round(h.similarity, 3),
        "matched_by": [name for name, rank in (("meaning", h.vector_rank), ("keywords", h.keyword_rank)) if rank],
    } for h in hits]
