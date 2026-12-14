r"""Compare retrieval methods on the demo campaign with labelled questions. Local only.

Run from backend/:
    .\.venv\Scripts\python.exe ..\evals\eval_retrieval.py
    .\.venv\Scripts\python.exe ..\evals\eval_retrieval.py --variants synapsed portfolio --limit 10 --json results\run1.json

Needs DATABASE_URL and DATABASE_URL_ADMIN. Creates a throwaway workspace, loads the demo into it (vectors come from the
demo file, so no API calls) and always deletes the workspace afterwards. Query vectors are cached by
build_eval_embeddings.py.
"""

import argparse
import json
import pathlib
import sys
from collections import defaultdict
from uuid import uuid4

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

import psycopg  # noqa: E402

from app.core import database  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import load_definition, load_demo, text_key  # noqa: E402
from build_eval_embeddings import load_cache, load_questions  # noqa: E402
from metrics import KS, Summary, expanded_query, negative_summary, outcome, pct  # noqa: E402
from retrieval_variants import VARIANTS, Query  # noqa: E402


def build_query(q: dict, vectors: dict) -> Query:
    expanded = expanded_query(q["question"], q.get("previous"))
    return Query(q["question"], vectors[text_key(q["question"])], expanded, vectors[text_key(expanded)])


def resource_keys(conn, campaign) -> dict:
    """resource id -> demo key (r1, g7 ...), matched on content because some titles repeat."""
    by_content = {r["content"]: r["key"] for r in load_definition()["resources"]}
    rows = conn.execute("select id, content from resources where campaign_id = %s", (campaign,)).fetchall()
    return {row["id"]: by_content[row["content"]] for row in rows}


def use_title_headers(conn, campaign) -> None:
    """Replace every passage's vector with the vector of "<title>\n\n<passage>" (chunk headers test), cached on disk."""
    import gzip
    from pgvector import Vector
    from ai_pipeline.embedder import embed_texts

    cache_path = HERE / "demo_hdr_vectors.json.gz"
    cache = json.load(gzip.open(cache_path, "rt", encoding="utf-8")) if cache_path.exists() else {}
    rows = conn.execute(
        "select c.id, c.content, r.title from resource_chunks c join resources r on r.id = c.resource_id where r.campaign_id = %s", (campaign,)).fetchall()
    missing = [r for r in rows if text_key(r["title"] + "||" + r["content"]) not in cache]
    for i in range(0, len(missing), 40):
        batch = missing[i : i + 40]
        for r, v in zip(batch, embed_texts([r["title"] + "\n\n" + r["content"] for r in batch])):
            cache[text_key(r["title"] + "||" + r["content"])] = [round(x, 5) for x in v]
    if missing:
        with gzip.open(cache_path, "wt", encoding="utf-8") as handle:
            json.dump(cache, handle, separators=(",", ":"))
    for r in rows:
        conn.execute("update resource_chunks set embedding = %s where id = %s", (Vector(cache[text_key(r["title"] + "||" + r["content"])]), r["id"]))


def run(variants: list[str], limit: int, headers: bool = False) -> dict:
    settings = get_settings()
    if not (settings.database_url and settings.database_url_admin):
        raise SystemExit("DATABASE_URL and DATABASE_URL_ADMIN must be set")
    questions = load_questions()[:limit] if limit else load_questions()
    vectors = load_cache()
    user, workspace = uuid4(), None
    items: list[dict] = []
    database.init_pool()
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Retrieval eval', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Eval') returning id", (workspace,)).fetchone()["id"]
            load_demo(conn, campaign)
            if headers:
                use_title_headers(conn, campaign)
            keys = resource_keys(conn, campaign)
            for q in questions:
                query = build_query(q, vectors)
                row = {"id": q["id"], "category": q["category"], "question": q["question"], "expected": q["expected"], "variants": {}}
                for name in variants:
                    results = VARIANTS[name](conn, campaign, query)
                    row["variants"][name] = [
                        {"key": keys[r.resource_id], "vector_rank": r.vector_rank, "keyword_rank": r.keyword_rank,
                         "similarity": None if r.similarity is None else round(r.similarity, 3)} for r in results]
                items.append(row)
    finally:
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
        database.close_pool()
    return {"variants": variants, "items": items}


def summarise(report: dict) -> None:
    variants = report["variants"]
    overall = {v: Summary() for v in variants}
    by_category: dict[str, dict[str, Summary]] = defaultdict(lambda: {v: Summary() for v in variants})
    negatives = {v: ([], []) for v in variants}
    misses: dict[str, list[str]] = {v: [] for v in variants}
    for item in report["items"]:
        for v in variants:
            returned = item["variants"][v]
            if not item["expected"]:
                negatives[v][0].append(len(returned))
                negatives[v][1].append(max((r["similarity"] for r in returned if r["similarity"] is not None), default=None))
                continue
            o = outcome(item["expected"], [r["key"] for r in returned])
            overall[v].add(o)
            by_category[item["category"]][v].add(o)
            if not o.hit(8):
                misses[v].append(f"{item['id']} {item['question']!r}")

    width = max(len(v) for v in variants)
    header = " " * width + "  " + "  ".join(f"hit@{k:<2}" for k in KS) + "   MRR"

    def line(name: str, s: Summary) -> str:
        return f"{name:<{width}}  " + "  ".join(f"{pct(s.rate(k)):>6}" for k in KS) + f"  {s.mrr or 0:5.2f}"

    print("\n=== OVERALL (questions with an answer) ===")
    print(header)
    for v in variants:
        print(line(v, overall[v]))
    for category, summaries in by_category.items():
        n = summaries[variants[0]].items
        print(f"\n--- {category} ({n}) ---")
        print(header)
        for v in variants:
            print(line(v, summaries[v]))
    print("\n=== NEGATIVES (nothing should be found) ===")
    for v in variants:
        s = negative_summary(*negatives[v])
        top = "-" if s["mean_top_similarity"] is None else f"{s['mean_top_similarity']:.2f}"
        print(f"{v:<{width}}  returned nothing {s['returned_nothing']}/{s['items']}   mean best similarity {top}")
    print("\n=== NOT FOUND IN TOP 8 ===")
    for v in variants:
        print(f"{v} ({len(misses[v])})")
        for m in misses[v]:
            print(f"   {m}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--variants", nargs="+", choices=list(VARIANTS), default=list(VARIANTS))
    parser.add_argument("--headers", action="store_true", help="embed each passage with its title in front")
    parser.add_argument("--limit", type=int, default=0, help="only the first N questions")
    parser.add_argument("--json", help="write the full report here, relative to evals/")
    args = parser.parse_args()
    report = run(args.variants, args.limit, args.headers)
    summarise(report)
    if args.json:
        path = HERE / args.json
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"\nwrote {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
