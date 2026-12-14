"""Tests for the chat tools eval: its scoring, and that every expected fact is really in the demo campaign's data.

Run from backend/: .venv/Scripts/python -m pytest ../evals/test_chat_tools_eval.py -q
The demo-data test is skipped without DATABASE_URL and DATABASE_URL_ADMIN.
"""

import pathlib
import sys
from uuid import uuid4

import psycopg
import pytest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

from app.api.chat_tools import ANALYSIS_SCHEMAS, SCHEMAS, CampaignTools  # noqa: E402
from app.core import database  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import load_demo  # noqa: E402
from eval_chat_tools import _spellings, facts_found, flow_followed, load_aggregate, resolve_facts, tool_choice_right  # noqa: E402

CORE = {s["function"]["name"] for s in SCHEMAS}
TOOLS = CORE | {s["function"]["name"] for s in ANALYSIS_SCHEMAS}
settings = get_settings()
needs_db = pytest.mark.skipif(not (settings.database_url and settings.database_url_admin), reason="needs DATABASE_URL and DATABASE_URL_ADMIN")


def use(tool, ok=True, cached=False):
    return {"tool": tool, "arguments": {}, "ok": ok, "cached": cached}


def test_facts_ignore_case_spaces_and_hyphens_but_numbers_must_be_whole():
    assert facts_found("The Mid-Market segment raised it 14 times.", [["midmarket", "mid market"], ["14"]]) == [True, True]
    assert facts_found("Scores of 540 and 3150.", [["315"], ["54"], ["540"]]) == [False, False, True]
    assert facts_found("It is 47.4% of the score.", [["47"], ["47.4"]]) == [False, True]
    assert facts_found(None, [["7"]]) == [False]
    assert facts_found("Mid\u2011Market customers, 47.4\u202f%", [["mid-market"], ["47.4"]]) == [True, True]


def test_tool_choice_needs_one_of_the_tools_with_valid_arguments():
    assert tool_choice_right([use("search_sources"), use("theme_stats")], ["theme_stats"])
    assert not tool_choice_right([use("theme_stats", ok=False)], ["theme_stats"])
    assert not tool_choice_right([], ["theme_stats"])


def test_a_flow_needs_its_first_lookup_then_a_follow_up_then_a_verified_quote():
    flow = {"first": "get_roadmap", "then_any": ["theme_stats", "search_sources"], "verified_citation": True}
    quote = [{"verified": True}]
    assert flow_followed([use("get_roadmap"), use("search_sources")], quote, flow)
    assert not flow_followed([use("search_sources"), use("get_roadmap")], quote, flow)  # the follow-up came first
    assert not flow_followed([use("get_roadmap"), use("theme_stats", ok=False)], quote, flow)
    assert not flow_followed([use("get_roadmap"), use("theme_stats")], [{"verified": False}], flow)


def test_a_figure_read_at_run_time_matches_how_models_round_it():
    assert _spellings(21.78) == ["21.78", "21.8", "22"] and _spellings(5) == ["5", "5.0"] and _spellings("rising") == ["rising"]
    assert facts_found("about 22 a week, an estimate", [["estimate"], _spellings(21.78)]) == [True, True]


def test_every_question_names_real_tools_and_has_facts():
    questions = load_aggregate()
    assert len({q["id"] for q in questions}) == len(questions) >= 8
    for q in questions:
        assert q["facts"] and all(q["facts"]) and set(q["tools"]) <= TOOLS and q["proof"]["tool"] in TOOLS, q["id"]
        assert q.get("analysis") or set(q["tools"]) <= CORE, q["id"]  # a core question must be answerable with the core tools
        if "flow" in q:
            assert {q["flow"]["first"], *q["flow"]["then_any"]} <= TOOLS


@needs_db
def test_every_expected_fact_is_in_the_demo_data():
    who, workspace = uuid4(), None
    database.init_pool()
    try:
        with database.user_tx(who) as conn:
            workspace = conn.execute("select create_workspace('Facts check', 'Eval', 'SaaS') as id").fetchone()["id"]
            campaign = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'Eval') returning id", (workspace,)).fetchone()["id"]
            load_demo(conn, campaign)
        tools = CampaignTools(who, campaign, lambda *a: [], [], analysis=True)
        for q in load_aggregate():
            facts = resolve_facts(q, tools)
            output = tools.run(q["proof"]["tool"], q["proof"]["arguments"])
            assert all(facts_found(output, facts)), (q["id"], facts_found(output, facts))
    finally:
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
