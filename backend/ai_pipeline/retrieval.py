"""Hybrid search over approved sources: vectors find paraphrases, keywords find exact terms.

Embeddings blur feature names, error codes and short Malay words ("SSO", "eksport"), so the same
query also runs as a keyword search (Postgres full text, the `simple` configuration so no English
stemming gets in the way). The source title is searched too, weighted above the passage text, and
numbers such as ticket 5130 count as search words. The two ranked lists are merged with Reciprocal
Rank Fusion, which needs no score calibration between them.
"""

import re
from dataclasses import dataclass
from uuid import UUID

import psycopg
from pgvector import Vector

RRF_K = 60
CANDIDATES = 12  # taken from each list before fusing
MAX_KEYWORDS = 12
MAX_KEYWORD_CHARS = 40
# A query word is only searched by keyword when it is rare in the campaign: found in at most RARE_SHARE of its passages
# or in at most RARE_FLOOR of them (so a small campaign keeps its product terms). Judged on a sample of TERM_SAMPLE
# passages, which is exact for small campaigns and keeps the cost flat for large ones.
RARE_SHARE = 0.05
RARE_FLOOR = 5
TERM_SAMPLE = 300

# Words that match nearly every chunk: dropped from the keyword query so real terms decide the ranking.
STOPWORDS = {
    "the", "and", "are", "was", "were", "what", "which", "who", "whom", "when", "where", "why", "how", "does",
    "did", "for", "with", "that", "this", "these", "those", "from", "have", "has", "had", "about", "they",
    "their", "there", "been", "would", "could", "should", "can", "any", "all", "our", "your", "you", "not",
    "yang", "dan", "untuk", "dengan", "apa", "ini", "itu", "adalah", "kepada", "dalam", "pada", "tidak",
    "saya", "kami", "anda", "ada", "atau", "dari", "ke", "di",
}
_WORD = re.compile(r"\w+", re.UNICODE)

VECTOR_SQL = """
    select c.id as chunk_id, c.resource_id, r.title as resource_title, c.content, c.start_offset, c.end_offset,
           1 - (c.embedding <=> %(vector)s) as similarity
    from resource_chunks c join resources r on r.id = c.resource_id
    where r.campaign_id = %(campaign)s and r.status = 'approved'
      and (%(only)s::uuid[] is null or r.id = any(%(only)s::uuid[]))
    order by c.embedding <=> %(vector)s
    limit %(n)s
"""

# The terms are OR-ed, so a source matches when its title or its passage does. The text-search data is stored
# (schema.sql section 31), and the search starts from the campaign's own sources, so its cost follows the size of the
# campaign, not of the whole database. The title is weighted above the passage text.
KEYWORD_SQL = """
    select c.id as chunk_id, c.resource_id, r.title as resource_title, c.content, c.start_offset, c.end_offset,
           ts_rank(setweight(r.title_tsv, 'A') || setweight(c.search_tsv, 'B'), q) as rank
    from resource_chunks c join resources r on r.id = c.resource_id, to_tsquery('simple', %(query)s) q
    where r.campaign_id = %(campaign)s and r.status = 'approved'
      and (%(only)s::uuid[] is null or r.id = any(%(only)s::uuid[]))
      and (c.search_tsv @@ q or r.title_tsv @@ q)
    order by rank desc, c.id
    limit %(n)s
"""

# How many sampled passages (title or text) contain each query word. Ordering by a hash of the id gives an unbiased sample
# and, unlike "order by c.id", makes the planner start from the campaign instead of walking the whole table's id index.
TERM_COUNT_SQL = """
    with sample as (
        select c.search_tsv as tv, r.title_tsv as tt
        from resource_chunks c join resources r on r.id = c.resource_id
        where r.campaign_id = %(campaign)s and r.status = 'approved'
          and (%(only)s::uuid[] is null or r.id = any(%(only)s::uuid[]))
        order by hashtext(c.id::text)
        limit %(sample)s
    )
    select t.term, count(*) filter (where s.tv @@ q.q or s.tt @@ q.q) as found, count(*) as sampled
    from unnest(%(terms)s::text[]) as t(term)
    cross join lateral (select to_tsquery('simple', t.term) as q) q
    cross join sample s
    group by t.term
"""


@dataclass
class Hit:
    chunk_id: UUID
    resource_id: UUID
    resource_title: str
    content: str
    start_offset: int
    end_offset: int
    score: float = 0.0  # reciprocal rank fusion
    similarity: float | None = None  # cosine similarity when the vector search found it
    vector_rank: int | None = None  # 1-based position in each list, None when absent
    keyword_rank: int | None = None


def keyword_query(text: str) -> str | None:
    """A safe to_tsquery string (terms OR-ed together), or None when nothing searchable is left.

    Only word characters survive, so user text can never inject tsquery syntax.
    """
    seen: dict[str, None] = {}
    for word in _WORD.findall(text.lower()):
        if len(word) >= 3 and word not in STOPWORDS and len(word) <= MAX_KEYWORD_CHARS and "_" not in word:
            seen.setdefault(word)
    terms = list(seen)[:MAX_KEYWORDS]
    return " | ".join(terms) if terms else None


def rare_terms(conn: psycopg.Connection, params: dict, query: str) -> str | None:
    """The words of a keyword_query that are rare in the campaign (see RARE_SHARE), or None when none are.

    Common words ("install", "using") match most passages and add noise to the fusion, so the vector list decides alone
    when nothing in the question is specific.
    """
    terms = query.split(" | ")
    rows = conn.execute(TERM_COUNT_SQL, {"campaign": params["campaign"], "only": params["only"], "sample": TERM_SAMPLE, "terms": terms}).fetchall()
    keep = {r["term"] for r in rows if r["found"] <= max(RARE_SHARE * r["sampled"], RARE_FLOOR)}
    kept = [t for t in terms if t in keep]
    return " | ".join(kept) if kept else None


def fuse(vector_hits: list[Hit], keyword_hits: list[Hit], limit: int) -> list[Hit]:
    """Merge two ranked lists. A chunk found by both rises above chunks found by only one."""
    merged: dict[UUID, Hit] = {}
    for rank, hit in enumerate(vector_hits, start=1):
        hit.vector_rank = rank
        hit.score += 1 / (RRF_K + rank)
        merged[hit.chunk_id] = hit
    for rank, hit in enumerate(keyword_hits, start=1):
        existing = merged.get(hit.chunk_id)
        if existing is None:
            merged[hit.chunk_id] = existing = hit
        existing.keyword_rank = rank
        existing.score += 1 / (RRF_K + rank)
    return sorted(merged.values(), key=lambda h: (-h.score, h.vector_rank or 999, h.keyword_rank or 999, h.chunk_id))[:limit]


def _hit(row: dict, similarity: float | None = None) -> Hit:
    return Hit(row["chunk_id"], row["resource_id"], row["resource_title"], row["content"],
               row["start_offset"], row["end_offset"], similarity=similarity)


def hybrid_search(
    conn: psycopg.Connection, campaign_id: UUID | str, text: str, vector, *, limit: int = 8,
    resource_ids: list[UUID | str] | None = None,
) -> list[Hit]:
    """Approved chunks of the campaign (optionally only from some resources), best first.

    With vector=None (the question could not be embedded) only the keyword list runs, over every question word.
    """
    params = {"campaign": campaign_id, "only": [str(r) for r in resource_ids] if resource_ids else None, "n": CANDIDATES}
    vector_hits: list[Hit] = []
    if vector is not None:
        # The index picks its nearest passages before the campaign filter is applied; without this a campaign that is a small
        # share of the table gets back far fewer than CANDIDATES rows. Local to the transaction.
        conn.execute("select set_config('hnsw.iterative_scan', 'relaxed_order', true)")
        vector_hits = [_hit(r, float(r["similarity"])) for r in conn.execute(VECTOR_SQL, {**params, "vector": Vector(vector)}).fetchall()]
        # relaxed_order can return rows slightly out of order
        vector_hits.sort(key=lambda h: (-h.similarity, h.chunk_id))
    query = keyword_query(text)
    # Without a vector list there is nothing to decide when no word is rare, so every word is searched
    query = rare_terms(conn, params, query) if query and vector is not None else query
    keyword_hits = [_hit(r) for r in conn.execute(KEYWORD_SQL, {**params, "query": query}).fetchall()] if query else []
    return fuse(vector_hits, keyword_hits, limit)
