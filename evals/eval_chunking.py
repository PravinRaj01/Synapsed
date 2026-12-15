r"""Chunk size and overlap: retrieval on both eval corpora with the sources re-chunked at each setting. Local only.

Run from backend/ (the first run embeds the new passages, paced for the free tier; later runs cost no API calls):
    .\.venv\Scripts\python.exe ..\evals\eval_chunking.py --json results\chunking1.json

Both corpora are labelled by source, not by passage (the demo's 58 questions name the sources that answer them; a
big-corpus question names the README its passage came from), so re-chunking needs no relabelling: a question is hit at
k when any passage of an expected source is in the top k. Positions count passages, as the model sees them: smaller
chunks let one source fill several of the top places.

For each setting the campaign's passages are deleted and inserted again from the app's own chunker, with vectors from
the same embedding model. Vectors are cached by passage text in chunking_vectors.json.gz (git-ignored), seeded from the
demo's stored vectors and the big corpus cache, so only passages that are new at a setting are embedded.
Loads into throwaway workspaces and always deletes them afterwards.
"""

import argparse
import gzip
import json
import pathlib
import sys
import time
from uuid import uuid4

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

import psycopg  # noqa: E402
from pgvector import Vector  # noqa: E402

from app.core import database  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import load_definition, load_demo, load_embeddings, text_key  # noqa: E402
from app.ingestion.chunking import chunk_text  # noqa: E402
from build_eval_embeddings import load_cache, load_questions  # noqa: E402
from ai_pipeline.embedder import embed_texts  # noqa: E402
from eval_bigcorpus import build_cache  # noqa: E402
from eval_retrieval import resource_keys  # noqa: E402
from metrics import KS, Summary, outcome  # noqa: E402
from retrieval_variants import VARIANTS, Query  # noqa: E402

SETTINGS = [(600, 0), (600, 150), (1200, 0), (1200, 150), (2000, 0), (2000, 150)]
CURRENT = (1200, 150)
VECTORS = HERE / "chunking_vectors.json.gz"
METHODS = ["synapsed", "synapsed_vector"]


def load_vectors() -> dict:
    if VECTORS.exists():
        with gzip.open(VECTORS, "rt", encoding="utf-8") as handle:
            return json.load(handle)
    return {}


def save_vectors(cache: dict) -> None:
    with gzip.open(VECTORS, "wt", encoding="utf-8") as handle:
        json.dump(cache, handle, separators=(",", ":"))


BATCH, PAUSE = 40, 40.0  # the free tier allows 30,000 embedding tokens a minute and 1,000 embedding requests a day


class QuotaSpent(Exception):
    pass


def ensure_vectors(texts: list[str], cache: dict) -> int:
    """Embed the passages not cached yet, saving after every batch so no paid call is lost. Returns how many.

    Raises QuotaSpent when the daily embedding quota runs out; what was embedded so far is kept."""
    missing = list(dict.fromkeys(t for t in texts if text_key(t) not in cache))
    for i in range(0, len(missing), BATCH):
        if i:
            time.sleep(PAUSE)
        batch = missing[i : i + BATCH]
        try:
            vectors = embed_texts(batch, task_type="RETRIEVAL_DOCUMENT")
        except Exception as exc:
            if "RESOURCE_EXHAUSTED" in str(exc) or "429" in str(exc):
                raise QuotaSpent(f"embedding quota spent with {len(missing) - i} passages still to embed") from exc
            raise
        for text, vector in zip(batch, vectors):
            cache[text_key(text)] = [round(x, 5) for x in vector]
        save_vectors(cache)
        print(f"  embedded {i + len(batch)}/{len(missing)}", flush=True)
    return len(missing)


def prepare(texts: list[str], settings: list[tuple[int, int]], cache: dict) -> tuple[dict, list[tuple[int, int]]]:
    """Embed every setting's new passages before any database work, so no transaction waits on the paced API calls.

    Returns the passages embedded per setting and the settings that are ready; if the quota runs out, the rest wait."""
    embedded, ready = {}, []
    for size, overlap in settings:
        passages = [c.content for t in texts for c in chunk_text(t, size, overlap)]
        try:
            embedded[f"{size}/{overlap}"] = ensure_vectors(passages, cache)
        except QuotaSpent as exc:
            print(f"{size}/{overlap} skipped: {exc}; run again after the daily reset", flush=True)
            continue
        ready.append((size, overlap))
    return embedded, ready


def rechunk(conn, campaign, size: int, overlap: int, cache: dict) -> dict:
    """Replace the campaign's passages with the chunker's output at this setting. Returns passage counts."""
    sources = conn.execute("select id, content from resources where campaign_id = %s", (campaign,)).fetchall()
    chunks = {s["id"]: chunk_text(s["content"], size, overlap) for s in sources}
    texts = [c.content for cs in chunks.values() for c in cs]
    conn.execute("delete from resource_chunks where resource_id in (select id from resources where campaign_id = %s)", (campaign,))
    for rid, cs in chunks.items():
        for c in cs:
            conn.execute(
                "insert into resource_chunks (resource_id, chunk_index, content, start_offset, end_offset, embedding) "
                "values (%s, %s, %s, %s, %s, %s)", (rid, c.index, c.content, c.start, c.end, Vector(cache[text_key(c.content)])))
    return {"passages": len(texts), "characters": sum(len(t) for t in texts)}


def score(conn, campaign, questions: list[dict]) -> dict:
    """hit@k and MRR per method over the questions that have an answer; `expected` holds resource ids as strings."""
    out = {}
    for name in METHODS:
        summary = Summary()
        for q in questions:
            ranked = [str(r.resource_id) for r in VARIANTS[name](conn, campaign, q["query"])]
            summary.add(outcome(q["expected"], ranked))
        out[name] = {"items": summary.items, **{f"hit@{k}": summary.rate(k) for k in KS}, "mrr": summary.mrr}
    return out


def demo_run(cache: dict, settings: list[tuple[int, int]]) -> dict:
    vectors = load_cache()
    for text, vector in load_embeddings().items():
        cache.setdefault(text, vector)  # the demo's own vectors of its 1,200 / 150 passages, keyed by text_key
    embedded, settings = prepare([r["content"] for r in load_definition()["resources"]], settings, cache)
    user, workspace, results = uuid4(), None, {}
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Chunking eval', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Eval') returning id", (workspace,)).fetchone()["id"]
            load_demo(conn, campaign)
            by_key = {v: str(k) for k, v in resource_keys(conn, campaign).items()}
            questions = [{"query": Query(q["question"], vectors[text_key(q["question"])]), "expected": [by_key[k] for k in q["expected"]]}
                         for q in load_questions() if q["expected"]]
            for size, overlap in settings:
                counts = rechunk(conn, campaign, size, overlap, cache)
                results[f"{size}/{overlap}"] = {**counts, "newly_embedded": embedded[f"{size}/{overlap}"], **score(conn, campaign, questions)}
                print(f"demo {size}/{overlap}: {results[f'{size}/{overlap}']}", flush=True)
    finally:
        _drop(workspace)
    return results


def big_run(cache: dict, settings: list[tuple[int, int]]) -> dict:
    big = build_cache()
    for text, vector in big["chunk_vectors"].items():
        cache.setdefault(text, vector)  # already keyed by text_key of the 1,200 / 150 passages
    embedded, settings = prepare([d["text"] for d in big["docs"]], settings, cache)
    user, workspace, results = uuid4(), None, {}
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Chunking eval big', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Big eval') returning id", (workspace,)).fetchone()["id"]
            ids = [str(conn.execute(
                "insert into resources (campaign_id, title, source_type, content, content_hash, status) "
                "values (%s, %s, 'ticket', %s, %s, 'approved') returning id", (campaign, d["title"], d["text"], text_key(d["text"]))).fetchone()["id"])
                for d in big["docs"]]
            questions = [{"query": Query(q["question"], big["question_vectors"][text_key(q["question"])]), "expected": [ids[q["doc"]]]}
                         for q in big["questions"]]
            for size, overlap in settings:
                counts = rechunk(conn, campaign, size, overlap, cache)
                results[f"{size}/{overlap}"] = {**counts, "newly_embedded": embedded[f"{size}/{overlap}"], **score(conn, campaign, questions)}
                print(f"big {size}/{overlap}: {results[f'{size}/{overlap}']}", flush=True)
    finally:
        _drop(workspace)
    return results


def _drop(workspace) -> None:
    if workspace is not None:
        with psycopg.connect(get_settings().database_url_admin) as admin:
            admin.execute("delete from workspaces where id = %s", (workspace,))


def table(label: str, results: dict) -> None:
    print(f"\n=== {label} ===")
    print(f"{'setting':10}{'passages':>9}{'embedded':>9}   " + "   ".join(f"{m}: hit@1 hit@3 MRR" for m in METHODS))
    for setting, r in results.items():
        cells = "   ".join(f"{' ' * (len(m) - 4)}{r[m]['hit@1']:6.0%} {r[m]['hit@3']:5.0%} {r[m]['mrr']:4.2f}" for m in METHODS)
        mark = " *" if setting == f"{CURRENT[0]}/{CURRENT[1]}" else ""
        print(f"{setting + mark:10}{r['passages']:>9}{r['newly_embedded']:>9}   {cells}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--corpus", choices=["demo", "big", "both"], default="both")
    parser.add_argument("--settings", nargs="+", help="only these, as size/overlap (default: all six)")
    parser.add_argument("--json", help="write the results here, relative to evals/")
    args = parser.parse_args()
    chosen = [tuple(int(x) for x in s.split("/")) for s in args.settings] if args.settings else SETTINGS
    settings = get_settings()
    if not (settings.database_url and settings.database_url_admin):
        raise SystemExit("DATABASE_URL and DATABASE_URL_ADMIN must be set")
    cache, report = load_vectors(), {}
    database.init_pool()
    try:
        if args.corpus in ("demo", "both"):
            report["demo"] = demo_run(cache, chosen)
        if args.corpus in ("big", "both"):
            report["big"] = big_run(cache, chosen)
    finally:
        save_vectors(cache)
        database.close_pool()
    for name, results in report.items():
        table(name, results)
    if args.json:
        (HERE / args.json).write_text(json.dumps(report, indent=1), encoding="utf-8")
        print(f"\nwrote {HERE / args.json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
