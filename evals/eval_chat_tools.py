r"""Chat with tools against chat without them, through the real /chat route on the demo campaign.

Run from backend/ (makes real model calls: about 1 per question without tools, 2 to 5 with them, paced):
    .\.venv\Scripts\python.exe ..\evals\eval_chat_tools.py --json results\chat_tools1.json

Two question sets go through both modes, `search` (CHAT_TOOLS off: one search, then an answer) and `tools`:
- the aggregate questions in chat_tool_questions.json (counts, segments, the roadmap). An answer is correct when every
  expected fact is in it. The tool choice is right when one of the question's tools was called with valid arguments.
- the 15 grounding questions of eval_grounding.py, to check that tools do not make ordinary answers worse.
Mode `tools_all` also offers the analysis tools (CHAT_ANALYSIS_TOOLS), to see whether a longer tool list costs accuracy
on the same questions; the questions marked `analysis` in the file need those tools.
The workspace is created for the run and always deleted.
"""

import argparse
import json
import pathlib
import re
import sys
import time
from uuid import uuid4

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

import psycopg  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import chat as chat_api  # noqa: E402
from app.api.chat_tools import CampaignTools  # noqa: E402
from app.core import database  # noqa: E402
from app.core.auth import AuthUser, current_user  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import load_demo, text_key  # noqa: E402
from app.main import app  # noqa: E402
from build_eval_embeddings import load_cache, load_questions  # noqa: E402
from eval_grounding import DEFAULT_IDS as GROUNDING_IDS  # noqa: E402
from eval_retrieval import resource_keys  # noqa: E402

QUESTIONS = HERE / "chat_tool_questions.json"
MODES = ("search", "tools", "tools_all")


def load_aggregate() -> list[dict]:
    return json.loads(QUESTIONS.read_text(encoding="utf-8"))["questions"]


def _plain(text: str) -> str:
    # Models write hyphens and spaces in several Unicode forms ("Mid\u2011Market", a narrow space before %).
    return re.sub(r"[\s\-\u2010-\u2015\u00a0\u202f]+", " ", text.lower())


def facts_found(answer: str | None, facts: list[list[str]]) -> list[bool]:
    """For each fact, whether any of its spellings is in the answer (case, spaces and hyphens ignored; numbers whole)."""
    if not answer:
        return [False] * len(facts)
    text = _plain(answer)
    def has(spelling: str) -> bool:
        s = _plain(spelling)
        return bool(re.search(rf"(?<![\d.]){re.escape(s)}(?![\d]|\.\d)", text)) if s[0].isdigit() else s in text
    return [any(has(s) for s in fact) for fact in facts]


def _at(data, path: str):
    for part in path.split("."):
        data = data[int(part)] if isinstance(data, list) else data[part]
    return data


def _spellings(value) -> list[str]:
    if isinstance(value, (int, float)):
        return sorted({f"{value:g}", f"{value:.1f}", str(round(value))})
    return [str(value)]


def resolve_facts(q: dict, tools: CampaignTools) -> list[list[str]]:
    """The question's facts, plus those read now from its proof tool (figures that move with the calendar)."""
    if not q.get("fact_paths"):
        return q["facts"]
    output = json.loads(tools.run(q["proof"]["tool"], q["proof"]["arguments"]))
    extra = [[s for path in alternatives.split("|") for s in _spellings(_at(output, path))] for alternatives in q["fact_paths"]]
    return q["facts"] + extra


def tool_choice_right(uses: list[dict], tools: list[str]) -> bool:
    return any(u["ok"] and u["tool"] in tools for u in uses)


def flow_followed(uses: list[dict], citations: list[dict], flow: dict) -> bool:
    """The first lookup was made with valid arguments, one of the follow-ups after it, and a quote was verified."""
    ok = [u["tool"] for u in uses if u["ok"] and not u["cached"]]
    if flow["first"] not in ok:
        return False
    after = ok[ok.index(flow["first"]) + 1:]
    if not any(t in flow["then_any"] for t in after):
        return False
    return not flow.get("verified_citation") or any(c["verified"] for c in citations)


def run(modes: list[str], aggregate_ids: list[str] | None, grounding_ids: list[str], pause: float) -> list[dict]:
    settings = get_settings()
    if not (settings.database_url and settings.database_url_admin):
        raise SystemExit("DATABASE_URL and DATABASE_URL_ADMIN must be set")
    aggregate = [q for q in load_aggregate() if not aggregate_ids or q["id"] in aggregate_ids]
    grounding = {q["id"]: q for q in load_questions()}
    vectors, real_embed, real_llm = load_cache(), chat_api.embed_query, chat_api.call_llm
    # Grounding questions reuse the cached vectors the other evals use; new questions are embedded for real.
    chat_api.embed_query = lambda text: vectors.get(text_key(text)) or real_embed(text)
    # Every reply the model gives, tool steps and the retry included, so a refusal can be read without a rerun.
    replies: list[dict] = []

    def recording_llm(*args, **kwargs):
        completion = real_llm(*args, **kwargs)
        replies.append({"provider": completion.provider, "text": completion.text, "tool_calls": [c.name for c in completion.tool_calls]})
        return completion

    chat_api.call_llm = recording_llm
    settings.rate_limit_enabled = False
    who, workspace, rows = uuid4(), None, []
    app.dependency_overrides[current_user] = lambda: AuthUser(id=who)
    database.init_pool()
    try:
        with database.user_tx(who) as conn:
            workspace = conn.execute("select create_workspace('Chat tools eval', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Eval') returning id", (workspace,)).fetchone()["id"]
            load_demo(conn, campaign)
            keys = {str(k): v for k, v in resource_keys(conn, campaign).items()}
        proof = CampaignTools(who, campaign, lambda *a: [], [], analysis=True)
        facts = {q["id"]: resolve_facts(q, proof) for q in aggregate}
        cases = [("aggregate", q) for q in aggregate] + [("grounding", {**grounding[i], "id": i}) for i in grounding_ids]
        with TestClient(app) as client:
            for kind, q in cases:
                for mode in modes:
                    settings.chat_tools = mode != "search"
                    settings.chat_analysis_tools = mode == "tools_all"
                    replies.clear()
                    started = time.monotonic()
                    r = client.post("/api/v1/chat", json={"campaign_id": str(campaign), "question": q["question"]})
                    wall_ms = int((time.monotonic() - started) * 1000)
                    out = r.json() if r.status_code == 200 else {"refused": True, "reason": f"http_{r.status_code}", "citations": []}
                    row = {
                        "id": q["id"], "kind": kind, "mode": mode, "question": q["question"], "answer": out.get("answer"),
                        "refused": out["refused"], "reason": out.get("reason"), "model": out.get("model"), "tokens": out.get("tokens", 0),
                        "wall_ms": wall_ms, "retried": out.get("retried", False), "fallbacks": out.get("fallbacks", []),
                        "tools_used": out.get("tools_used", []), "data_used": out.get("data_used", []), "replies": list(replies),
                        "citations": [{"n": c["n"], "verified": c["verified"], "source": keys.get(c["resource_id"])} for c in out.get("citations", [])],
                    }
                    if kind == "aggregate":
                        row["analysis"] = bool(q.get("analysis"))
                        row["expected_facts"] = facts[q["id"]]
                        row["facts"] = facts_found(row["answer"], facts[q["id"]])
                        row["correct"] = not row["refused"] and all(row["facts"])
                        row["tool_right"] = tool_choice_right(row["tools_used"], q["tools"])
                        if q.get("flow"):
                            row["flow"] = flow_followed(row["tools_used"], row["citations"], q["flow"])
                        verdict = "correct" if row["correct"] else ("REFUSED" if row["refused"] else "wrong")
                    else:
                        row["expected"] = q["expected"]
                        verdict = "REFUSED" if row["refused"] else "answered"
                    rows.append(row)
                    print(f"{q['id']} {mode:<9} {verdict:<8} {row['reason'] or '':<14} lookups={[u['tool'] for u in row['tools_used']]} "
                          f"tokens={row['tokens']} {wall_ms} ms")
                    time.sleep(pause)
    finally:
        app.dependency_overrides.pop(current_user, None)
        chat_api.embed_query = real_embed
        chat_api.call_llm = real_llm
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
        database.close_pool()
    return rows


def rescore(rows: list[dict]) -> list[dict]:
    """Score saved rows again with the current rules, without calling any model."""
    questions = {q["id"]: q for q in load_aggregate()}
    for row in rows:
        q = questions.get(row["id"]) if row["kind"] == "aggregate" else None
        if q:
            row["analysis"] = bool(q.get("analysis"))
            row["facts"] = facts_found(row["answer"], row.get("expected_facts") or q["facts"])
            row["correct"] = not row["refused"] and all(row["facts"])
            row["tool_right"] = tool_choice_right(row["tools_used"], q["tools"])
            if q.get("flow"):
                row["flow"] = flow_followed(row["tools_used"], row["citations"], q["flow"])
    return rows


def _median(values: list[int]) -> int:
    values = sorted(values)
    return values[len(values) // 2] if values else 0


def summarise(rows: list[dict]) -> dict:
    report = {}
    for mode in sorted({r["mode"] for r in rows}):
        mine = [r for r in rows if r["mode"] == mode and r["kind"] == "aggregate"]
        agg = [r for r in mine if not r.get("analysis")]
        ana = [r for r in mine if r.get("analysis")]
        grd = [r for r in rows if r["mode"] == mode and r["kind"] == "grounding"]
        pos, neg = [r for r in grd if r["expected"]], [r for r in grd if not r["expected"]]
        answered = [r for r in pos if not r["refused"]]
        cites = [c for r in answered for c in r["citations"]]
        calls = [u for r in mine + grd for u in r["tools_used"]]
        flows = [r["flow"] for r in agg if "flow" in r]
        report[mode] = {
            "aggregate_correct": (sum(r["correct"] for r in agg), len(agg)),
            "aggregate_refused": (sum(r["refused"] for r in agg), len(agg)),
            "tool_choice_right": (sum(r["tool_right"] for r in agg), len(agg)),
            "tool_calls_valid": (sum(u["ok"] for u in calls), len(calls)),
            "flow_followed": (sum(flows), len(flows)),
            "analysis_correct": (sum(r["correct"] for r in ana), len(ana)),
            "analysis_refused": (sum(r["refused"] for r in ana), len(ana)),
            "analysis_tool_right": (sum(r["tool_right"] for r in ana), len(ana)),
            "grounding_answered": (len(answered), len(pos)),
            "grounding_cited_expected": (sum(bool({c["source"] for c in r["citations"]} & set(r["expected"])) for r in answered), len(answered)),
            "grounding_verified": (sum(c["verified"] for c in cites), len(cites)),
            "grounding_refused_negatives": (sum(r["refused"] for r in neg), len(neg)),
            "lookups_per_answer_median": _median([len(r["tools_used"]) for r in mine + grd]),
            "tokens_median": _median([r["tokens"] for r in mine + grd if r["tokens"]]),
            "seconds_median": round(_median([r["wall_ms"] for r in mine + grd]) / 1000, 1),
        }
    print("\n=== CHAT TOOLS SUMMARY ===")
    for mode, numbers in report.items():
        print(f"\n{mode}")
        for name, value in numbers.items():
            print(f"  {name:<30} {value[0]}/{value[1]}" if isinstance(value, tuple) else f"  {name:<30} {value}")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--modes", nargs="+", choices=MODES, default=list(MODES))
    parser.add_argument("--ids", nargs="+", help="only these aggregate questions (default: all)")
    parser.add_argument("--grounding", nargs="*", default=GROUNDING_IDS, help="grounding question ids (none: skip them)")
    parser.add_argument("--pause", type=float, default=4.0, help="seconds between questions (free-tier limits)")
    parser.add_argument("--json", help="write the rows and the summary here, relative to evals/")
    parser.add_argument("--rescore", help="score a saved run again (relative to evals/) instead of running; no model calls")
    args = parser.parse_args()
    if args.rescore:
        rows = rescore(json.loads((HERE / args.rescore).read_text(encoding="utf-8"))["rows"])
    else:
        rows = run(args.modes, args.ids, args.grounding, args.pause)
    report = summarise(rows)
    if args.json:
        path = HERE / args.json
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"summary": report, "rows": rows}, indent=2, default=str), encoding="utf-8")
        print(f"\nwrote {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
