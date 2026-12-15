"""Chat with the approved sources, and search across them."""

import logging
import re
from dataclasses import asdict
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ai_pipeline import chat as chat_logic
from ai_pipeline import chat_agent
from ai_pipeline import own_model
from ai_pipeline.embedder import embed_texts
from ai_pipeline.narrative import only_known_numbers
from ai_pipeline.providers import AllProvidersFailed, Completion, chain_for, complete, failure_message, parse_json_reply
from ai_pipeline.retrieval import Hit, hybrid_search
from ai_pipeline.telemetry import record_completion
from app.api.chat_tools import CampaignTools
from app.api.common import require_campaign
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import user_tx
from app.core.rate_limit import limited
from app.core.language import detect_language

logger = logging.getLogger("synapsed.chat")

router = APIRouter(prefix="/api/v1", tags=["chat"])

CONTEXT_CHUNKS = 6  # passages sent to the model
SNIPPET_CHARS = 300
NUMBERS_NOTE = (
    "Your answer states a figure that is not in the data or the sources. Reply again in the same JSON format, using only "
    "numbers that appear in them, with no new totals or percentages."
)
DATA_NOTE = (
    "You looked up campaign data but gave no answer. Reply again in the same JSON format, answering from the data with "
    "its [D1] markers and stating the figures that support the answer. Set \"answer\" to null only if the data and the "
    "sources really do not answer the question."
)
CITE_DATA_NOTE = (
    "Your answer cites nothing. Reply again in the same JSON format with the same answer, putting the [D1] marker of the "
    "data it comes from (or the [n] of a source it quotes) after each claim."
)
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


def call_llm(messages: list[dict], language: str | None, tools: list[dict] | None = None) -> Completion:
    """The model call for a chat turn, with tools the model may call instead of answering; tests replace this."""
    return complete(messages, chain_for(language), max_tokens=900, json_mode=tools is None, tools=tools)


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


class ToolUseOut(BaseModel):
    tool: str  # search_sources | theme_stats | list_pain_points | segment_breakdown | get_roadmap | open_source, and with CHAT_ANALYSIS_TOOLS: recent_changes | forecast_trend | what_if_weights | opportunity_matrix | campaign_health
    arguments: dict
    ok: bool  # False when the call was refused (a bad argument) or failed
    cached: bool  # the same call was made earlier in this answer, so its result was reused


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
    tools_used: list[ToolUseOut] = []  # what the model looked up before answering, in order
    data_used: list[str] = []  # the tools whose computed data the answer relies on (shown as "from campaign data")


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
    own_model.use_for_campaign(user.id, req.campaign_id, needs_search=True)
    persona, source_ids = None, req.source_ids
    if req.persona_id:
        persona, source_ids = _persona_sources(user.id, req.campaign_id, req.persona_id, req.source_ids)
    refusal = chat_logic.persona_refusal(persona["segment"]) if persona else chat_logic.REFUSAL
    asked = {"persona": persona["name"], "segment": persona["segment"]} if persona else None
    hits, keyword_only = _retrieve(user.id, req.campaign_id, req.question, source_ids, CONTEXT_CHUNKS) if not (persona and not source_ids) else ([], False)
    base = {"asked": asked, "keyword_only": keyword_only, "retrieved": [_describe(n, h) for n, h in enumerate(hits, start=1)], "model": None, "tokens": 0, "latency_ms": 0, "fallbacks": [], "retried": False}
    if not hits:
        return {**base, "answer": None, "refused": True, "reason": "no_sources", "message": refusal, "citations": []}

    if get_settings().chat_tools and not persona and not req.source_ids:
        # Tools see the whole campaign, so a narrowed question (a persona, or the context checklist) keeps the plain path.
        try:
            return _answer_with_tools(req, user, hits, base)
        except AllProvidersFailed as exc:
            logger.warning("Chat with tools unavailable, answering from the first search only: %s", exc)

    messages = chat_logic.build_messages(req.question, hits, [t.model_dump() for t in req.history], persona)
    try:
        completion = call_llm(messages, question_language(req.question))
    except AllProvidersFailed as exc:
        logger.warning("Chat unavailable: %s", exc)
        raise HTTPException(502, failure_message(exc, "The answer service is unavailable right now. Try again shortly.")) from exc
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


def _check(text: str, tools: CampaignTools, question: str) -> tuple[chat_logic.ChatResult, bool]:
    """The checked answer, and whether it was turned down for a figure that is not in the data or the sources."""
    result = chat_logic.parse_answer(text, tools.hits, len(tools.data))
    if result.refused or not result.data:
        return result, False
    plain = chat_logic._MARKER.sub("", result.answer)
    if only_known_numbers(plain, [tools.data, [h.content for h in tools.hits], question]):
        return result, False
    return chat_logic.ChatResult(None, reason="ungrounded"), True


def _cites_nothing(reply: str) -> bool:
    """True when a readable reply has no [n] or [Dn] marker in its answer and lists no sources."""
    try:
        parsed = parse_json_reply(reply)
    except ValueError:
        return False
    if not isinstance(parsed, dict) or not isinstance(parsed.get("answer"), str):
        return False
    return not parsed.get("sources") and not re.search(r"\[D?\d+\]|【", parsed["answer"], re.IGNORECASE)


def _answer_with_tools(req: ChatRequest, user: AuthUser, hits: list[Hit], base: dict) -> dict:
    """The chat agent: look things up with tools, then answer with checked citations. Raises AllProvidersFailed."""
    language = question_language(req.question)
    analysis = get_settings().chat_analysis_tools
    tools = CampaignTools(user.id, req.campaign_id, lambda text, only, limit: _retrieve(user.id, req.campaign_id, text, only, limit)[0], hits,
                          analysis=analysis)
    messages = chat_agent.build_messages(req.question, hits, [t.model_dump() for t in req.history], analysis=analysis)
    run = chat_agent.run(messages, tools, lambda m, t: call_llm(m, language, tools=t),
                         max_steps=get_settings().chat_tool_max_steps, on_completion=lambda c: _record(user.id, req.campaign_id, c))
    completion, completions = run.completion, list(run.completions)
    result, bad_figure = _check(completion.text, tools, req.question)
    retried = False
    # An empty or unreadable reply after a data lookup is a slip, not a refusal: the data is there to answer from.
    empty_after_data = result.reason in ("not_in_sources", "unreadable_reply") and bool(tools.data)
    if result.reason == "ungrounded" or empty_after_data:
        # An answer that cites nothing after a data lookup is told so, not that its quotes were not found.
        uncited = not bad_figure and bool(tools.data) and _cites_nothing(completion.text)
        note = (DATA_NOTE if empty_after_data else NUMBERS_NOTE if bad_figure else CITE_DATA_NOTE if uncited
                else chat_logic.RETRY_NOTE)
        retry = chat_agent.plain_messages(run.messages) + [{"role": "assistant", "content": completion.text}, {"role": "user", "content": note}]
        try:
            again = call_llm(retry, language)
        except AllProvidersFailed:
            again = None
        if again is not None:
            _record(user.id, req.campaign_id, again)
            completions.append(again)
            retried = True
            second, _ = _check(again.text, tools, req.question)
            if not second.refused:
                completion, result = again, second
    for citation in result.citations:
        citation.chunk_id = str(tools.chunk_for(citation.n, citation.start_offset))
    return {
        **base, "retrieved": [_describe(n, h) for n, h in enumerate(tools.hits, start=1)],
        "model": f"{completion.provider}:{completion.model}", "tokens": sum(c.total_tokens for c in completions),
        "latency_ms": sum(c.latency_ms for c in completions), "fallbacks": [f for c in completions for f in c.failed_before],
        "retried": retried, "answer": result.answer, "refused": result.refused, "reason": result.reason,
        "message": chat_logic.REFUSAL if result.refused else None,
        "citations": [asdict(c) for c in result.citations],
        "tools_used": [asdict(u) for u in run.uses],
        "data_used": list(dict.fromkeys(tools.data[n - 1]["tool"] for n in result.data)),
    }


@router.get("/search", response_model=list[SearchHitOut])
def search(
    campaign_id: UUID, q: str = Query(min_length=2, max_length=300), limit: int = Query(10, ge=1, le=20),
    source_ids: list[UUID] | None = Query(None, max_length=50), user: AuthUser = Depends(limited("search")),
):
    """Hybrid search over approved sources: passages that match by meaning or by exact words."""
    require_campaign(user.id, campaign_id)
    own_model.use_for_campaign(user.id, campaign_id, needs_search=True)
    hits, _ = _retrieve(user.id, campaign_id, q, source_ids, limit)
    return [{
        "chunk_id": h.chunk_id, "resource_id": h.resource_id, "resource_title": h.resource_title,
        "snippet": h.content[:SNIPPET_CHARS], "start_offset": h.start_offset, "end_offset": h.end_offset,
        "score": round(h.score, 5), "similarity": None if h.similarity is None else round(h.similarity, 3),
        "matched_by": [name for name, rank in (("meaning", h.vector_rank), ("keywords", h.keyword_rank)) if rank],
    } for h in hits]
