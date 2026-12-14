"""The search methods the eval compares, all over the same Synapsed tables.

synapsed*   the app's own code (ai_pipeline.retrieval), alone or with one list switched off.
portfolio*  a port of the search query behind my portfolio site's chat assistant, adapted to resource_chunks:
            one query with two CTEs, `english` stemming, plainto_tsquery with & swapped for |,
            ts_rank_cd, title weighted above content, cosine floor 0.55 on the vector side only,
            pool 20, top 8, RRF k=60, and short messages borrowing the previous question.
"""

from dataclasses import dataclass

from pgvector import Vector

from ai_pipeline import retrieval as rt

TOP = 8  # the portfolio's RAG_TOP_K; Synapsed's chat uses 6, which is covered by hit@6
MIN_COSINE = 0.55
POOL = 20

PORTFOLIO_SQL = """
    with vec as (
        select c.id, row_number() over (order by c.embedding <=> %(vector)s) as rnk
        from resource_chunks c join resources r on r.id = c.resource_id
        where %(use_vec)s and c.embedding is not null
          and r.campaign_id = %(campaign)s and r.status = 'approved'
          and 1 - (c.embedding <=> %(vector)s) >= %(min_cos)s
        order by rnk limit %(pool)s
    ),
    q as (
        select replace(plainto_tsquery('english', %(text)s)::text, '&', '|')::tsquery as tsq
    ),
    fts as (
        select c.id,
               row_number() over (order by ts_rank_cd(
                   setweight(to_tsvector('english', r.title), 'A') || setweight(to_tsvector('english', c.content), 'B'), q.tsq) desc) as rnk
        from resource_chunks c join resources r on r.id = c.resource_id, q
        where %(use_fts)s
          and r.campaign_id = %(campaign)s and r.status = 'approved'
          and (setweight(to_tsvector('english', r.title), 'A') || setweight(to_tsvector('english', c.content), 'B')) @@ q.tsq
        order by rnk limit %(pool)s
    )
    select c.id as chunk_id, c.resource_id, r.title as resource_title, c.content, c.start_offset, c.end_offset,
           coalesce(1.0 / (60 + vec.rnk), 0) + coalesce(1.0 / (60 + fts.rnk), 0) as score,
           vec.rnk as vec_rank, fts.rnk as fts_rank,
           1 - (c.embedding <=> %(vector)s) as similarity
    from resource_chunks c join resources r on r.id = c.resource_id
    left join vec on vec.id = c.id
    left join fts on fts.id = c.id
    where vec.id is not null or fts.id is not null
    order by score desc
    limit %(k)s
"""


@dataclass
class Result:
    resource_id: object
    vector_rank: int | None
    keyword_rank: int | None
    similarity: float | None


@dataclass
class Query:
    """What a variant is given: the question as typed and as expanded for short follow-ups, each with its vector."""
    text: str
    vector: list[float]
    expanded_text: str
    expanded_vector: list[float]


def _from_hits(hits: list[rt.Hit]) -> list[Result]:
    return [Result(h.resource_id, h.vector_rank, h.keyword_rank, h.similarity) for h in hits]


def synapsed(conn, campaign, q: Query) -> list[Result]:
    return _from_hits(rt.hybrid_search(conn, campaign, q.text, q.vector, limit=TOP))


def _params(campaign, q_vector) -> dict:
    return {"campaign": campaign, "only": None, "n": rt.CANDIDATES, "vector": Vector(q_vector)}


def synapsed_vector(conn, campaign, q: Query) -> list[Result]:
    rows = conn.execute(rt.VECTOR_SQL, _params(campaign, q.vector)).fetchall()
    return _from_hits(rt.fuse([rt._hit(r, float(r["similarity"])) for r in rows], [], TOP))


def synapsed_keyword(conn, campaign, q: Query) -> list[Result]:
    query = rt.keyword_query(q.text)
    if not query:
        return []
    rows = conn.execute(rt.KEYWORD_SQL, {**_params(campaign, q.vector), "query": query}).fetchall()
    return _from_hits(rt.fuse([], [rt._hit(r) for r in rows], TOP))


def _portfolio(conn, campaign, q: Query, *, use_vec: bool, use_fts: bool) -> list[Result]:
    rows = conn.execute(PORTFOLIO_SQL, {
        "campaign": campaign, "vector": Vector(q.expanded_vector), "text": q.expanded_text,
        "use_vec": use_vec, "use_fts": use_fts, "min_cos": MIN_COSINE, "pool": POOL, "k": TOP,
    }).fetchall()
    return [Result(r["resource_id"], r["vec_rank"], r["fts_rank"], float(r["similarity"])) for r in rows]


def portfolio(conn, campaign, q: Query) -> list[Result]:
    return _portfolio(conn, campaign, q, use_vec=True, use_fts=True)


def portfolio_vector(conn, campaign, q: Query) -> list[Result]:
    return _portfolio(conn, campaign, q, use_vec=True, use_fts=False)


def portfolio_keyword(conn, campaign, q: Query) -> list[Result]:
    return _portfolio(conn, campaign, q, use_vec=False, use_fts=True)


KEYWORD_FIXED_SQL = """
    select c.id as chunk_id, c.resource_id, r.title as resource_title, c.content, c.start_offset, c.end_offset,
           ts_rank(tv, q) as rank
    from resource_chunks c join resources r on r.id = c.resource_id,
         lateral (select setweight(to_tsvector('simple', r.title), 'A') || setweight(to_tsvector('simple', c.content), 'B') as tv) t,
         to_tsquery('simple', %(query)s) q
    where r.campaign_id = %(campaign)s and r.status = 'approved'
      and (%(only)s::uuid[] is null or r.id = any(%(only)s::uuid[]))
      and tv @@ q
    order by rank desc
    limit %(n)s
"""


def keyword_query_fixed(text: str) -> str | None:
    """keyword_query, but keeping digit-only words (ticket numbers) and letting titles be matched."""
    seen: dict[str, None] = {}
    for word in rt._WORD.findall(text.lower()):
        if len(word) >= 3 and word not in rt.STOPWORDS and len(word) <= rt.MAX_KEYWORD_CHARS and "_" not in word:
            seen.setdefault(word)
    terms = list(seen)[: rt.MAX_KEYWORDS]
    return " | ".join(terms) if terms else None


def synapsed_fixed(conn, campaign, q: Query) -> list[Result]:
    """Synapsed's own vector search + the keyword search with the eval's two findings fixed: digit words and titles."""
    rows = conn.execute(rt.VECTOR_SQL, {**_params(campaign, q.vector), "n": rt.CANDIDATES}).fetchall()
    vector_hits = [rt._hit(r, float(r["similarity"])) for r in rows]
    query = keyword_query_fixed(q.text)
    keyword_hits = []
    if query:
        rows = conn.execute(KEYWORD_FIXED_SQL, {**_params(campaign, q.vector), "query": query}).fetchall()
        keyword_hits = [rt._hit(r) for r in rows]
    return _from_hits(rt.fuse(vector_hits, keyword_hits, TOP))


_BM25_DOCS: dict = {}  # campaign -> [(chunk row, token list, term counts)], read once per run


def _bm25_docs(conn, campaign) -> list:
    if campaign not in _BM25_DOCS:
        rows = conn.execute(
            "select c.id as chunk_id, c.resource_id, r.title as resource_title, c.content, c.start_offset, c.end_offset "
            "from resource_chunks c join resources r on r.id = c.resource_id "
            "where r.campaign_id = %s and r.status = 'approved' order by c.id", (campaign,)).fetchall()
        docs = []
        for row in rows:
            tokens = rt._WORD.findall(f"{row['resource_title']} {row['content']}".lower())  # title counts once, no stop list
            counts: dict[str, int] = {}
            for t in tokens:
                counts[t] = counts.get(t, 0) + 1
            docs.append((row, len(tokens), counts))
        _BM25_DOCS[campaign] = docs
    return _BM25_DOCS[campaign]


def bm25_hits(conn, campaign, text: str, k1: float = 1.2, b: float = 0.75) -> list[rt.Hit]:
    """Okapi BM25 over title + passage, the same query words as the app (digits kept), ranked best first."""
    from math import log
    query = keyword_query_fixed(text)
    if not query:
        return []
    terms = [t.strip() for t in query.split("|")]
    docs = _bm25_docs(conn, campaign)
    n = len(docs)
    avg = (sum(length for _, length, _ in docs) / n) if n else 1
    scored = []
    for row, length, counts in docs:
        score = 0.0
        for t in terms:
            tf = counts.get(t, 0)
            if tf:
                df = sum(1 for _, _, c in docs if t in c)
                idf = log(1 + (n - df + 0.5) / (df + 0.5))
                score += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * length / avg))
        if score > 0:
            scored.append((score, row))
    scored.sort(key=lambda s: (-s[0], s[1]["chunk_id"]))
    return [rt._hit(row) for _, row in scored[: rt.CANDIDATES]]


def synapsed_bm25(conn, campaign, q: Query) -> list[Result]:
    """Synapsed's vector search + Okapi BM25 as the keyword list (local Python, not a database index)."""
    rows = conn.execute(rt.VECTOR_SQL, {**_params(campaign, q.vector), "n": rt.CANDIDATES}).fetchall()
    vector_hits = [rt._hit(r, float(r["similarity"])) for r in rows]
    return _from_hits(rt.fuse(vector_hits, bm25_hits(conn, campaign, q.text), TOP))


def bm25_keyword(conn, campaign, q: Query) -> list[Result]:
    return _from_hits(rt.fuse([], bm25_hits(conn, campaign, q.text), TOP))


# ---- fusion experiments: the app's own two lists, changed one way at a time ----

def fuse_weighted(vector_hits: list, keyword_hits: list, limit: int, kw_weight: float = 1.0) -> list:
    """rt.fuse with the keyword list's reciprocal-rank contribution multiplied by kw_weight."""
    merged = {}
    for rank, hit in enumerate(vector_hits, start=1):
        hit.vector_rank = rank
        hit.score += 1 / (rt.RRF_K + rank)
        merged[hit.chunk_id] = hit
    for rank, hit in enumerate(keyword_hits, start=1):
        existing = merged.get(hit.chunk_id)
        if existing is None:
            merged[hit.chunk_id] = existing = hit
        existing.keyword_rank = rank
        existing.score += kw_weight / (rt.RRF_K + rank)
    return sorted(merged.values(), key=lambda h: (-h.score, h.vector_rank or 999, h.keyword_rank or 999, h.chunk_id))[:limit]


def _app_vector(conn, campaign, q: Query) -> list:
    rows = conn.execute(rt.VECTOR_SQL, {**_params(campaign, q.vector), "n": rt.CANDIDATES}).fetchall()
    return [rt._hit(r, float(r["similarity"])) for r in rows]


def _app_keyword(conn, campaign, q: Query, query: str | None) -> list:
    if not query:
        return []
    return [rt._hit(r) for r in conn.execute(rt.KEYWORD_SQL, {**_params(campaign, q.vector), "query": query}).fetchall()]


def _term_share(conn, campaign) -> dict:
    """term -> share of the campaign's passages (title + text) containing it."""
    docs = _bm25_docs(conn, campaign)
    if "_share" not in _BM25_DOCS:
        _BM25_DOCS["_share"] = {}
    cache = _BM25_DOCS["_share"].setdefault(campaign, {})
    if not cache:
        for _, _, counts in docs:
            for t in counts:
                cache[t] = cache.get(t, 0) + 1
        for t in cache:
            cache[t] /= len(docs)
    return cache


def _weighted(weight):
    def variant(conn, campaign, q: Query) -> list[Result]:
        return _from_hits(fuse_weighted(_app_vector(conn, campaign, q), _app_keyword(conn, campaign, q, rt.keyword_query(q.text)), TOP, weight))
    return variant


def kw_top5(conn, campaign, q: Query) -> list[Result]:
    keyword = _app_keyword(conn, campaign, q, rt.keyword_query(q.text))[:5]
    return _from_hits(rt.fuse(_app_vector(conn, campaign, q), keyword, TOP))


def _rare_terms(conn, campaign, text: str, max_share: float, min_df: int = 0) -> list[str]:
    """Query words found in at most max_share of the passages, or in at most min_df passages (a floor for small campaigns)."""
    query = rt.keyword_query(text)
    if not query:
        return []
    share = _term_share(conn, campaign)
    n = len(_bm25_docs(conn, campaign))
    return [t.strip() for t in query.split("|") if share.get(t.strip(), 0) <= max_share or share.get(t.strip(), 0) * n <= min_df]


def _gated(max_share: float, min_df: int):
    def variant(conn, campaign, q: Query) -> list[Result]:
        terms = _rare_terms(conn, campaign, q.text, max_share, min_df)
        keyword = _app_keyword(conn, campaign, q, " | ".join(terms)) if terms else []
        return _from_hits(rt.fuse(_app_vector(conn, campaign, q), keyword, TOP))
    return variant


def idf_terms(conn, campaign, q: Query) -> list[Result]:
    """Drop query words found in more than 20% of the passages (all words stay when every one is common)."""
    terms = _rare_terms(conn, campaign, q.text, 0.20) or [t.strip() for t in (rt.keyword_query(q.text) or "").split("|") if t.strip()]
    keyword = _app_keyword(conn, campaign, q, " | ".join(terms) if terms else None)
    return _from_hits(rt.fuse(_app_vector(conn, campaign, q), keyword, TOP))


def kw_gate(conn, campaign, q: Query) -> list[Result]:
    """Use the keyword list only when the question has a rare word (under 5% of passages) or a number."""
    terms = _rare_terms(conn, campaign, q.text, 0.05)  # a number is rare in practice, so it passes this test too
    keyword = _app_keyword(conn, campaign, q, " | ".join(terms)) if terms else []
    return _from_hits(rt.fuse(_app_vector(conn, campaign, q), keyword, TOP))


def bm25_w05(conn, campaign, q: Query) -> list[Result]:
    return _from_hits(fuse_weighted(_app_vector(conn, campaign, q), bm25_hits(conn, campaign, q.text), TOP, 0.5))


def _with_candidates(n: int):
    """The shipped hybrid search with n candidates taken from each list before fusing."""
    def run(conn, campaign, q: Query) -> list[Result]:
        old, rt.CANDIDATES = rt.CANDIDATES, n
        try:
            return synapsed(conn, campaign, q)
        finally:
            rt.CANDIDATES = old
    return run


VARIANTS = {
    "cand8": _with_candidates(8),
    "cand20": _with_candidates(20),
    "cand30": _with_candidates(30),
    "kw_w05": _weighted(0.5),
    "kw_w03": _weighted(0.3),
    "kw_top5": kw_top5,
    "idf_terms": idf_terms,
    "kw_gate": kw_gate,
    "gate_5_df3": _gated(0.05, 3),
    "gate_10_df3": _gated(0.10, 3),
    "gate_5_df5": _gated(0.05, 5),
    "bm25_w05": bm25_w05,
    "synapsed_bm25": synapsed_bm25,
    "bm25_keyword": bm25_keyword,
    "synapsed": synapsed,
    "synapsed_fixed": synapsed_fixed,
    "synapsed_vector": synapsed_vector,
    "synapsed_keyword": synapsed_keyword,
    "portfolio": portfolio,
    "portfolio_vector": portfolio_vector,
    "portfolio_keyword": portfolio_keyword,
}
