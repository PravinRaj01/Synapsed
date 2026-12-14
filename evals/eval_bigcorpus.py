r"""Retrieval quality on a larger real-text corpus: ts_rank hybrid vs BM25 hybrid. Local only.

Run from backend/:
    .\.venv\Scripts\python.exe ..\evals\eval_bigcorpus.py --json results\big1.json

Corpus: the long descriptions (READMEs) of the Python packages installed in the backend venv, one source per package,
chunked with the app's own chunker. Questions are written by the app's LLM chain from sampled passages, two per passage:
"specific" (uses exact terms from the passage) and "paraphrase" (avoids them). The expected answer is the source the
passage came from. Passages, questions and vectors are cached in big_cache.json.gz, so a rerun costs no API calls.
Loads into a throwaway workspace and always deletes it afterwards.
"""

import argparse
import gzip
import importlib.metadata as md
import json
import pathlib
import random
import sys
import time
from collections import defaultdict
from uuid import uuid4

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

import psycopg  # noqa: E402
from pgvector import Vector  # noqa: E402

from ai_pipeline.embedder import embed_texts  # noqa: E402
from ai_pipeline.providers import chain_for, complete, parse_json_reply  # noqa: E402
from app.core import database  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import text_key  # noqa: E402
from app.ingestion.chunking import chunk_text  # noqa: E402
from retrieval_variants import VARIANTS, Query  # noqa: E402

CACHE = HERE / "big_cache.json.gz"
SOURCES, MAX_CHARS, SAMPLED = 60, 6000, 60
VARIANT_NAMES = ["synapsed", "synapsed_vector", "synapsed_keyword"]
PROMPT = (
    "Below is one passage from a document. Write two questions a user could ask whose answer is in this passage.\n"
    '1. "specific": it must contain one to three exact distinctive terms from the passage (a name, option, number, error text).\n'
    '2. "paraphrase": about the same fact, but it must NOT reuse the passage\'s distinctive words; describe the idea in other words.\n'
    'Reply with JSON only: {"specific": "...", "paraphrase": "..."}\n\nTitle: %s\n\nPassage:\n%s'
)


def paced_embed(texts: list[str], task_type: str, batch: int = 40, pause: float = 40.0) -> list[list[float]]:
    """embed_texts in small batches with a pause between them: the free tier allows 30,000 embedding tokens a minute."""
    vectors: list[list[float]] = []
    for i in range(0, len(texts), batch):
        if i:
            time.sleep(pause)
        vectors.extend(embed_texts(texts[i : i + batch], task_type=task_type))
        print(f"  embedded {len(vectors)}/{len(texts)}", flush=True)
    return vectors


def corpus() -> list[dict]:
    docs = []
    for dist in md.distributions():
        text = (dist.metadata.get_payload() or "").strip()
        name = dist.metadata.get("Name")
        if name and len(text) > 3000:
            docs.append({"title": name, "text": text[:MAX_CHARS]})
    docs.sort(key=lambda d: d["title"].lower())
    random.Random(7).shuffle(docs)
    docs = docs[:SOURCES]
    for doc in docs:
        doc["chunks"] = [c.content for c in chunk_text(doc["text"])]
    return docs


def build_cache() -> dict:
    if CACHE.exists():
        with gzip.open(CACHE, "rt", encoding="utf-8") as handle:
            return json.load(handle)
    docs = corpus()
    flat = [(i, c) for i, d in enumerate(docs) for c in d["chunks"]]
    print(f"{len(docs)} sources, {len(flat)} passages; embedding passages")
    vectors = paced_embed([c for _, c in flat], "RETRIEVAL_DOCUMENT")
    chunk_vectors = {text_key(c): [round(x, 5) for x in v] for (_, c), v in zip(flat, vectors)}
    rng = random.Random(11)
    sampled = rng.sample(flat, min(SAMPLED, len(flat)))
    questions = []
    for doc_index, chunk in sampled:
        title = docs[doc_index]["title"]
        try:
            reply = complete([{"role": "user", "content": PROMPT % (title, chunk)}], chain_for(None), max_tokens=300)
            data = parse_json_reply(reply.text)
            for kind in ("specific", "paraphrase"):
                questions.append({"kind": kind, "question": str(data[kind]).strip(), "doc": doc_index, "title": title})
        except Exception as exc:  # a failed generation just drops that passage
            print("skipped one passage:", type(exc).__name__)
    print(f"{len(questions)} questions; embedding them")
    q_vectors = paced_embed([q["question"] for q in questions], "RETRIEVAL_QUERY", batch=100)
    question_vectors = {text_key(q["question"]): [round(x, 5) for x in v] for q, v in zip(questions, q_vectors)}
    cache = {"docs": [{"title": d["title"], "text": d["text"]} for d in docs], "chunk_vectors": chunk_vectors,
             "questions": questions, "question_vectors": question_vectors}
    with gzip.open(CACHE, "wt", encoding="utf-8") as handle:
        json.dump(cache, handle, separators=(",", ":"))
    return cache


HEADER_CACHE = HERE / "big_hdr_vectors.json.gz"


def header_vectors(cache: dict) -> dict:
    """Vectors of "<title>\n\n<passage>" for every passage (chunk headers test), cached like the others."""
    if HEADER_CACHE.exists():
        with gzip.open(HEADER_CACHE, "rt", encoding="utf-8") as handle:
            return json.load(handle)
    flat = [(d["title"], c.content) for d in cache["docs"] for c in chunk_text(d["text"])]
    print(f"embedding {len(flat)} passages with a title header")
    vectors = paced_embed([f"{t}\n\n{c}" for t, c in flat], "RETRIEVAL_DOCUMENT")
    out = {text_key(c): [round(x, 5) for x in v] for (_, c), v in zip(flat, vectors)}
    with gzip.open(HEADER_CACHE, "wt", encoding="utf-8") as handle:
        json.dump(out, handle, separators=(",", ":"))
    return out


def run(cache: dict, headers: bool = False) -> list[dict]:
    if headers:
        cache = {**cache, "chunk_vectors": header_vectors(cache)}
    settings = get_settings()
    user, workspace = uuid4(), None
    rows: list[dict] = []
    database.init_pool()
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Big retrieval eval', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Big eval') returning id", (workspace,)).fetchone()["id"]
            resource_of: dict[int, object] = {}
            for i, doc in enumerate(cache["docs"]):
                rid = conn.execute(
                    "insert into resources (campaign_id, title, source_type, content, content_hash, status) "
                    "values (%s, %s, 'ticket', %s, %s, 'approved') returning id",
                    (campaign, doc["title"], doc["text"], text_key(doc["text"]))).fetchone()["id"]
                resource_of[i] = rid
                for chunk in chunk_text(doc["text"]):
                    conn.execute(
                        "insert into resource_chunks (resource_id, chunk_index, content, start_offset, end_offset, embedding) "
                        "values (%s, %s, %s, %s, %s, %s)",
                        (rid, chunk.index, chunk.content, chunk.start, chunk.end, Vector(cache["chunk_vectors"][text_key(chunk.content)])))
            for q in cache["questions"]:
                vec = cache["question_vectors"][text_key(q["question"])]
                query = Query(q["question"], vec, q["question"], vec)
                row = {"kind": q["kind"], "question": q["question"], "expected": str(resource_of[q["doc"]]), "ranks": {}}
                for name in VARIANT_NAMES:
                    results = VARIANTS[name](conn, campaign, query)
                    row["ranks"][name] = [str(r.resource_id) for r in results]
                    row.setdefault("detail", {})[name] = [(str(r.resource_id), r.vector_rank, r.keyword_rank) for r in results[:3]]
                row["titles"] = {str(rid): doc["title"] for rid, doc in ((resource_of[i], d) for i, d in enumerate(cache["docs"]))}
                rows.append(row)
    finally:
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
        database.close_pool()
    return rows


def summarise(rows: list[dict]) -> None:
    def table(label: str, subset: list[dict]) -> None:
        print(f"\n=== {label} ({len(subset)} questions) ===")
        print(f"{'':18}hit@1   hit@3   hit@6   hit@8    MRR")
        for name in VARIANT_NAMES:
            hits = {1: 0, 3: 0, 6: 0, 8: 0}
            mrr = 0.0
            for r in subset:
                ids = r["ranks"][name]
                pos = ids.index(r["expected"]) + 1 if r["expected"] in ids else None
                if pos:
                    mrr += 1 / pos
                    for k in hits:
                        hits[k] += pos <= k
            n = len(subset) or 1
            print(f"{name:18}" + "   ".join(f"{hits[k] / n:5.0%}" for k in hits) + f"   {mrr / n:5.2f}")

    table("ALL", rows)
    by_kind = defaultdict(list)
    for r in rows:
        by_kind[r["kind"]].append(r)
    for kind, subset in by_kind.items():
        table(kind, subset)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--headers", action="store_true", help="embed each passage with its title in front")
    parser.add_argument("--json", help="write the rows here, relative to evals/")
    args = parser.parse_args()
    rows = run(build_cache(), args.headers)
    summarise(rows)
    if args.json:
        (HERE / args.json).write_text(json.dumps(rows, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
