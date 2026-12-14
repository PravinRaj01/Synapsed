r"""Grounding check: send some eval questions through Synapsed's real answer layer with two retrieval methods.

Run from backend/ (makes real LLM calls, about 2 per question, paced):
    .\.venv\Scripts\python.exe ..\evals\eval_grounding.py --json results\grounding1.json

For each question the chosen method retrieves passages, then the app's own chat_logic.build_messages / call_llm /
parse_answer run, including the one retry the API does for ungrounded replies. Scores: did it answer or refuse, did the
citations point at the exact words (verified), and did it cite one of the expected sources.
"""

import argparse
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

from ai_pipeline import chat as chat_logic  # noqa: E402
from ai_pipeline import retrieval as rt  # noqa: E402
from ai_pipeline.providers import AllProvidersFailed  # noqa: E402
from app.api.chat import CONTEXT_CHUNKS, call_llm, question_language  # noqa: E402
from app.core import database  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import load_definition, load_demo, text_key  # noqa: E402
from build_eval_embeddings import load_cache, load_questions  # noqa: E402
from eval_retrieval import build_query, resource_keys  # noqa: E402
from metrics import SHORT_MESSAGE_CHARS  # noqa: E402
from retrieval_variants import PORTFOLIO_SQL, MIN_COSINE, POOL, TOP  # noqa: E402

DEFAULT_IDS = ["q01", "q02", "q05", "q07", "q10", "q14", "q19", "q23", "q28", "q31",   # answerable
               "q45", "q46", "q48", "q49", "q50"]                                      # not in the sources


def synapsed_hits(conn, campaign, q) -> list[rt.Hit]:
    return rt.hybrid_search(conn, campaign, q.text, q.vector, limit=CONTEXT_CHUNKS)


def portfolio_hits(conn, campaign, q) -> list[rt.Hit]:
    rows = conn.execute(PORTFOLIO_SQL, {"campaign": campaign, "vector": Vector(q.expanded_vector), "text": q.expanded_text,
                                        "use_vec": True, "use_fts": True, "min_cos": MIN_COSINE, "pool": POOL, "k": TOP}).fetchall()
    return [rt.Hit(r["chunk_id"], r["resource_id"], r["resource_title"], r["content"], r["start_offset"], r["end_offset"],
                   score=float(r["score"]), similarity=float(r["similarity"])) for r in rows]


METHODS = {"synapsed": synapsed_hits, "portfolio": portfolio_hits}


def answer(question: str, hits: list[rt.Hit]) -> dict:
    """Mirror of the /chat route after retrieval, without HTTP."""
    if not hits:
        return {"refused": True, "reason": "no_sources", "citations": [], "retried": False, "answer": None}
    messages = chat_logic.build_messages(question, hits, [], None)
    language = question_language(question)
    try:
        first = call_llm(messages, language)
    except AllProvidersFailed as exc:
        return {"refused": True, "reason": "llm_unavailable", "citations": [], "retried": False, "answer": None, "error": str(exc)[:120]}
    result, retried = chat_logic.parse_answer(first.text, hits), False
    if result.reason == "ungrounded":
        retry = messages + [{"role": "assistant", "content": first.text}, {"role": "user", "content": chat_logic.RETRY_NOTE}]
        try:
            second = chat_logic.parse_answer(call_llm(retry, language).text, hits)
            retried = True
            if not second.refused:
                result = second
        except AllProvidersFailed:
            pass
    return {"refused": result.refused, "reason": result.reason, "retried": retried, "answer": result.answer,
            "citations": [{"n": c.n, "resource_id": str(c.resource_id), "verified": c.verified} for c in result.citations]}


def run(ids: list[str], methods: list[str], pause: float) -> list[dict]:
    settings = get_settings()
    if not (settings.database_url and settings.database_url_admin):
        raise SystemExit("DATABASE_URL and DATABASE_URL_ADMIN must be set")
    questions = {q["id"]: q for q in load_questions()}
    vectors = load_cache()
    user, workspace, rows = uuid4(), None, []
    database.init_pool()
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Grounding eval', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Eval') returning id", (workspace,)).fetchone()["id"]
            load_demo(conn, campaign)
            keys = resource_keys(conn, campaign)
            by_text = {str(k): v for k, v in keys.items()}
            for qid in ids:
                q = questions[qid]
                query = build_query(q, vectors)
                for method in methods:
                    hits = METHODS[method](conn, campaign, query)
                    out = answer(q["question"], hits)
                    cited = {by_text[c["resource_id"]] for c in out["citations"]}
                    rows.append({"id": qid, "method": method, "question": q["question"], "expected": q["expected"],
                                 "retrieved": [keys[h.resource_id] for h in hits], "cited": sorted(cited), **out})
                    verdict = "REFUSED" if out["refused"] else "answered"
                    print(f"{qid} {method:<9} {verdict:<8} {out['reason'] or '':<14} cited={sorted(cited)} expected={q['expected']}")
                    time.sleep(pause)
    finally:
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
        database.close_pool()
    return rows


def summarise(rows: list[dict]) -> None:
    print("\n=== GROUNDING SUMMARY ===")
    for method in sorted({r["method"] for r in rows}):
        mine = [r for r in rows if r["method"] == method]
        pos = [r for r in mine if r["expected"]]
        neg = [r for r in mine if not r["expected"]]
        answered = [r for r in pos if not r["refused"]]
        cites = [c for r in answered for c in r["citations"]]
        hit_cited = [r for r in answered if set(r["cited"]) & set(r["expected"])]
        print(f"\n{method}")
        print(f"  answerable questions answered:      {len(answered)}/{len(pos)}")
        print(f"  ...cited an expected source:        {len(hit_cited)}/{len(answered)}")
        print(f"  ...citations verified to the words: {sum(c['verified'] for c in cites)}/{len(cites)}")
        print(f"  not-in-sources questions refused:   {sum(r['refused'] for r in neg)}/{len(neg)}")
        print(f"  needed the one retry:               {sum(r['retried'] for r in mine)}/{len(mine)}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--ids", nargs="+", default=DEFAULT_IDS)
    parser.add_argument("--methods", nargs="+", choices=list(METHODS), default=list(METHODS))
    parser.add_argument("--pause", type=float, default=4.0, help="seconds between model calls (free-tier limits)")
    parser.add_argument("--json", help="write the rows here, relative to evals/")
    args = parser.parse_args()
    rows = run(args.ids, args.methods, args.pause)
    summarise(rows)
    if args.json:
        path = HERE / args.json
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(rows, indent=2, default=str), encoding="utf-8")
        print(f"\nwrote {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
