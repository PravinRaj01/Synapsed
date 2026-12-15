"""The chat tools on the demo campaign, and chat with tools through the API, with the model scripted.

Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set. Each test loads the demo into a new campaign and the
workspace is deleted afterwards.
"""

import json
from types import SimpleNamespace
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from ai_pipeline import chat as cl
from ai_pipeline import chat_agent
from ai_pipeline.chat_agent import ToolError
from ai_pipeline.providers import AllProvidersFailed, Completion, ToolCall
from ai_pipeline.retrieval import Hit, hybrid_search
from app.api import chat as api
from app.api.chat_tools import MAX_FORECAST_WEEKS, MAX_PASSAGES, MAX_ROWS, CampaignTools
from app.core import database
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.ingestion.chunking import chunk_text
from app.main import app

settings = get_settings()
pytestmark = pytest.mark.skipif(
    not (settings.database_url and settings.database_url_admin), reason="DATABASE_URL and DATABASE_URL_ADMIN are not set")


@pytest.fixture(scope="module")
def demo():
    """One workspace with two demo campaigns: tools must never see the other one."""
    who = SimpleNamespace(id=uuid4())
    app.dependency_overrides[current_user] = lambda: AuthUser(id=who.id)
    with TestClient(app) as client:
        ws = client.post("/api/v1/workspaces", json={"name": "Chat tools test", "company": "Acme", "industry": "SaaS"}).json()
        ids = []
        for name in ("Demo", "Other"):
            cid = client.post("/api/v1/campaigns", json={"workspace_id": ws["id"], "name": name}).json()["id"]
            assert client.post(f"/api/v1/campaigns/{cid}/demo").status_code == 201
            ids.append(cid)
        yield SimpleNamespace(client=client, who=who, campaign=UUID(ids[0]), other=UUID(ids[1]))
    app.dependency_overrides.clear()
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from workspaces where id = %s", (ws["id"],))


def toolbox(demo, analysis=False) -> CampaignTools:
    def retrieve(text, only, limit):  # keyword search needs no embedding
        with database.user_tx(demo.who.id) as conn:
            return hybrid_search(conn, demo.campaign, text, None, limit=limit, resource_ids=only)
    return CampaignTools(demo.who.id, demo.campaign, retrieve, [], analysis=analysis)


def data(text: str) -> dict:
    return json.loads(text.split("\n\nQuotes:")[0])


def test_theme_stats_ranks_by_impact_and_by_one_segment(demo):
    tools = toolbox(demo)
    everything = data(tools.run("theme_stats", {}))
    assert everything["data"] == "D1" and everything["ranked_by"] == "Business Impact" and everything["themes_in_campaign"] == 7
    impacts = [t["business_impact"] for t in everything["themes"]]
    assert impacts == sorted(impacts, reverse=True) and impacts[0] == 100.0
    enterprise = data(tools.run("theme_stats", {"segment": "enterprise"}))
    counts = [t["mentions_from_Enterprise"] for t in enterprise["themes"]]
    assert enterprise["data"] == "D2" and counts == sorted(counts, reverse=True) and all(counts)
    one = data(tools.run("theme_stats", {"theme": "exports"}))  # part of a name is enough when only one theme has it
    assert [t["theme"] for t in one["themes"]] == ["Report exports time out"]
    assert len(tools.data) == 3


def test_an_unknown_or_ambiguous_name_lists_the_valid_ones(demo):
    tools = toolbox(demo)
    with pytest.raises(ToolError, match="no single theme matches 'payroll exports'.*Report exports time out"):
        tools.run("theme_stats", {"theme": "payroll exports"})
    with pytest.raises(ToolError, match="no single theme matches 'bank'"):  # two themes mention the bank
        tools.run("segment_breakdown", {"theme": "bank"})
    with pytest.raises(ToolError, match="The segments are: Enterprise; Free; Mid-Market"):
        tools.run("theme_stats", {"segment": "SMB"})
    with pytest.raises(ToolError, match="there is no tool called 'delete_everything'"):
        tools.run("delete_everything", {})


def test_pain_point_quotes_become_sources_whose_quotes_check_out(demo):
    tools = toolbox(demo)
    text = tools.run("list_pain_points", {"theme": "Report exports time out", "severity_min": 4, "limit": 3})
    result = data(text)
    assert result["shown"] == 3 and result["matching"] >= 3
    assert all(p["severity"] >= 4 and p["theme"] == "Report exports time out" for p in result["pain_points"])
    numbers = [p["quote_source"] for p in result["pain_points"]]
    assert numbers == [1, 2, 3] and '<source n="1"' in text
    quote = tools.hits[0].content
    checked = cl.parse_answer(json.dumps({"answer": "Exports time out [1].", "sources": [{"n": 1, "quote": quote}]}), tools.hits)
    assert checked.citations[0].verified and checked.citations[0].snippet == quote


def test_limits_and_bad_filters(demo):
    tools = toolbox(demo)
    assert data(tools.run("list_pain_points", {"limit": 500}))["shown"] == MAX_ROWS
    for bad in ({"severity_min": 9}, {"kind": "bug"}, {"sentiment": "angry"}, {"limit": "lots"}):
        with pytest.raises(ToolError):
            tools.run("list_pain_points", bad)


def test_segment_breakdown_explains_a_theme(demo):
    b = data(toolbox(demo).run("segment_breakdown", {"theme": "Report exports time out"}))
    shares = [s["share_of_score_percent"] for s in b["segments"]]
    assert b["theme"] == "Report exports time out" and abs(sum(shares) - 100) < 0.5 and shares == sorted(shares, reverse=True)
    assert sum(b["pain_points_by_severity"].values()) == sum(s["pain_points"] for s in b["segments"]) and 1 <= b["confidence_score"] <= 10


def test_the_roadmap_by_lane_and_theme(demo):
    tools = toolbox(demo)
    board = data(tools.run("get_roadmap", {}))["items"]
    lanes = [i["lane"] for i in board]
    assert lanes == sorted(lanes, key=["now", "next", "later"].index) and all(i["ice_score"] > 0 for i in board)
    now = data(tools.run("get_roadmap", {"lane": "now"}))["items"]
    assert now and {i["lane"] for i in now} == {"now"}
    exports = data(tools.run("get_roadmap", {"theme": "Report exports time out"}))["items"]
    assert [i["title"] for i in exports] == ["Fix large report exports"]
    with pytest.raises(ToolError):
        tools.run("get_roadmap", {"lane": "soon"})


# ---------------------------------------------------------------- analysis tools (CHAT_ANALYSIS_TOOLS)

def test_analysis_tools_are_offered_and_run_only_when_switched_on(demo):
    core, full = toolbox(demo), toolbox(demo, analysis=True)
    assert "campaign_health" not in core.offered and len(full.schemas) == len(core.schemas) + 5
    with pytest.raises(ToolError, match="no tool called 'campaign_health'"):
        core.run("campaign_health", {})
    assert "what_if_weights" not in chat_agent.build_messages("q", [])[0]["content"]  # no rules about tools it cannot call
    assert "what_if_weights" in chat_agent.build_messages("q", [], analysis=True)[0]["content"]


def test_campaign_health_and_the_matrix_match_the_pages(demo):
    tools = toolbox(demo, analysis=True)
    health = data(tools.run("campaign_health", {}))
    assert 0 <= health["health_score"] <= 100 and health["label"] and health["how"].startswith("100 minus")
    assert health["pain_points_and_requests"] >= health["critical_pain_points"] > 0 and health["themes"] >= 2
    assert health["critical_means"] == "severity 4 or 5, of 5"
    matrix = data(tools.run("opportunity_matrix", {}))
    assert len(matrix["themes"]) == health["themes"] and {t["quadrant"] for t in matrix["themes"]}
    assert [t["business_impact"] for t in matrix["themes"]] == sorted((t["business_impact"] for t in matrix["themes"]), reverse=True)


def test_a_forecast_is_an_estimate_with_a_range_for_a_theme(demo):
    out = data(toolbox(demo, analysis=True).run("forecast_trend", {"theme": "exports", "weeks": 3}))
    assert out["estimate"] is True and out["of"].endswith("Report exports time out") and out["note"]
    if out["forecast"]:  # the demo has enough weeks; a newer campaign gets the note instead
        assert len(out["forecast"]) == 3 and all(p["low"] <= p["estimate"] <= p["high"] for p in out["forecast"])
    assert len(data(toolbox(demo, analysis=True).run("forecast_trend", {"weeks": 99}))["forecast"]) in (0, MAX_FORECAST_WEEKS)


def test_a_what_if_computes_and_saves_nothing(demo):
    tools = toolbox(demo, analysis=True)
    with psycopg.connect(settings.database_url_admin) as admin:
        before = admin.execute("select name, weight from segments where campaign_id = %s order by name", (demo.campaign,)).fetchall()
    out = data(tools.run("what_if_weights", {"weights": [{"segment": "Enterprise", "weight": 6}]}))
    assert out["saved"] is False and out["weights"] == [{"segment": "Enterprise", "from": 3.0, "to": 6.0}]
    assert out["first_after"] == out["themes"][0]["theme"] and all({"rank_before", "rank_after"} <= t.keys() for t in out["themes"])
    with psycopg.connect(settings.database_url_admin) as admin:
        after = admin.execute("select name, weight from segments where campaign_id = %s order by name", (demo.campaign,)).fetchall()
    assert after == before


def test_bad_what_if_arguments_go_back_as_errors(demo):
    tools = toolbox(demo, analysis=True)
    for bad, says in (({}, "weights must be a list"), ({"weights": [{"segment": "Gold", "weight": 2}]}, "no single segment"),
                      ({"weights": [{"segment": "Free", "weight": "lots"}]}, "must be a number"),
                      ({"weights": [{"segment": "Free", "weight": 99}]}, "weight must be from 0")):
        with pytest.raises(ToolError, match=says):
            tools.run("what_if_weights", bad)


def test_recent_changes_names_themes_and_says_when_nothing_stands_out(demo):
    out = data(toolbox(demo, analysis=True).run("recent_changes", {}))
    assert out["days_of_data"] > 0 and all({"theme", "kind", "what"} <= c.keys() for c in out["changes"])
    assert out["changes"] or out["note"] == "Nothing stands out this week."


def test_search_asks_for_at_most_max_passages():
    asked = []
    tools = CampaignTools(UUID(int=1), UUID(int=2), lambda text, only, limit: asked.append(limit) or [], [])
    tools.run("search_sources", {"query": "exports", "limit": 50})
    tools.run("search_sources", {"query": "billing"})
    assert asked == [MAX_PASSAGES, 6]


def test_search_stays_in_the_campaign_can_narrow_to_a_segment_and_keeps_numbers(demo):
    tools = toolbox(demo)
    first = tools.run("search_sources", {"query": "export CSV timeout"})
    assert first.startswith("Passages for 'export CSV timeout'") and "a sample, not every mention" in first and tools.hits
    with psycopg.connect(settings.database_url_admin) as admin:
        theirs = {r[0] for r in admin.execute("select id from resources where campaign_id = %s", (demo.other,)).fetchall()}
        free = {r[0] for r in admin.execute(
            "select r.id from resources r join segments s on s.id = r.segment_id where r.campaign_id = %s and s.name = 'Free'",
            (demo.campaign,)).fetchall()}
    assert not {h.resource_id for h in tools.hits} & theirs
    count = len(tools.hits)
    again = tools.run("search_sources", {"query": "export CSV timeout"})  # the same passages keep their numbers
    assert len(tools.hits) == count and again == first
    tools.run("search_sources", {"query": "templates invoice", "segment": "Free"})
    assert {h.resource_id for h in tools.hits[count:]} <= free


def test_open_source_shows_a_whole_short_source_without_a_second_number(demo):
    tools = toolbox(demo)
    tools.run("search_sources", {"query": "month-end close reconciliation"})
    count = len(tools.hits)
    opened = tools.run("open_source", {"source": 1})
    assert opened.startswith("Source 1 opened") and "the whole source" in opened and '<source n="1"' in opened
    assert len(tools.hits) == count and not tools.opened  # every demo source fits in one passage
    assert tools.chunk_for(1, tools.hits[0].start_offset) == tools.hits[0].chunk_id
    with pytest.raises(ToolError, match="source must be a number from 1 to"):
        tools.run("open_source", {"source": 99})


def test_open_source_gives_a_wider_passage_its_own_number_and_cites_the_right_chunk(demo):
    long = " ".join(f"Sentence {i} about slow exports and month-end pain." for i in range(120))  # several chunks
    with psycopg.connect(settings.database_url_admin) as admin:
        rid = admin.execute(
            "insert into resources (campaign_id, title, source_type, content, content_hash, status) "
            "values (%s, 'Long interview', 'transcript', %s, %s, 'approved') returning id", (demo.campaign, long, uuid4().hex)).fetchone()[0]
        chunks = [(admin.execute(
            "insert into resource_chunks (resource_id, chunk_index, content, start_offset, end_offset) values (%s, %s, %s, %s, %s) returning id",
            (rid, c.index, c.content, c.start, c.end)).fetchone()[0], c) for c in chunk_text(long)]
    try:
        tools = toolbox(demo)
        third_id, third = chunks[2]
        tools.hits.append(Hit(third_id, rid, "Long interview", third.content, third.start, third.end))
        opened = tools.run("open_source", {"source": 1})
        assert '<source n="2"' in opened and tools.opened == {2} and "characters" in opened
        wide = tools.hits[1]
        assert wide.start_offset < third.start and wide.end_offset > third.end
        first_id, first = chunks[1]
        assert tools.chunk_for(2, first.start + 10) == first_id  # a quote from another part points at its own chunk
    finally:
        with psycopg.connect(settings.database_url_admin) as admin:
            admin.execute("delete from resources where id = %s", (rid,))


# ---------------------------------------------------------------- through the API, with the model scripted

def tool_reply(name, **args):
    return Completion("", "groq-fast", "gpt-oss", 400, 30, 300,
                      tool_calls=[ToolCall(f"c_{name}", name, args, json.dumps(args))])


def answer(text, sources=()):
    return Completion(json.dumps({"answer": text, "sources": list(sources)}), "groq-fast", "gpt-oss", 900, 60, 700)


@pytest.fixture
def model(demo, monkeypatch):
    state = SimpleNamespace(replies=[], offered=[])

    def llm(messages, language, tools=None):
        state.offered.append(tools is not None)
        step = state.replies.pop(0)
        if isinstance(step, Exception) or callable(step):
            if isinstance(step, Exception):
                raise step
            return step(messages, tools)
        return step

    def no_embedding(text):
        raise RuntimeError("no embedding in tests")

    monkeypatch.setattr(api, "call_llm", llm)
    monkeypatch.setattr(api, "embed_query", no_embedding)
    return state


def ask(demo, question, **extra):
    r = demo.client.post("/api/v1/chat", json={"campaign_id": str(demo.campaign), "question": question, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def top_theme(demo):
    stats = data(toolbox(demo).run("theme_stats", {}))["themes"][0]
    return stats["theme"], stats["mentions"]


def test_an_aggregate_question_is_answered_from_tool_data(demo, model):
    theme, mentions = top_theme(demo)
    model.replies = [tool_reply("theme_stats"), answer(f"{theme} ranks first, with {mentions} mentions [D1].")]
    out = ask(demo, "Which problem matters most to our customers?")
    assert not out["refused"] and out["answer"] == f"{theme} ranks first, with {mentions} mentions."
    assert out["tools_used"] == [{"tool": "theme_stats", "arguments": {}, "ok": True, "cached": False}]
    assert out["data_used"] == ["theme_stats"] and model.offered == [True, True]
    assert out["tokens"] == 430 + 960 and out["latency_ms"] == 1000


def test_a_figure_that_is_not_in_the_data_gets_one_retry_then_a_refusal(demo, model):
    model.replies = [tool_reply("theme_stats"), answer("Exports rank first, with 9999 mentions [D1]."),
                     answer("Exports rank first, with 8888 mentions [D1].")]
    out = ask(demo, "Which problem matters most to our customers?")
    assert out["refused"] and out["reason"] == "ungrounded" and out["retried"]
    assert model.offered == [True, True, False]


def test_a_retry_that_fixes_the_figure_is_used(demo, model):
    theme, mentions = top_theme(demo)

    def fixed(messages, tools):
        assert messages[-1]["content"] == api.NUMBERS_NOTE
        return answer(f"{theme} has {mentions} mentions [D1].")

    model.replies = [tool_reply("theme_stats"), answer("It has 9999 mentions [D1]."), fixed]
    out = ask(demo, "Which problem matters most to our customers?")
    assert not out["refused"] and str(mentions) in out["answer"] and out["retried"]


def test_a_health_answer_may_name_the_severity_threshold(demo, model):
    health = data(toolbox(demo, analysis=True).run("campaign_health", {}))
    text = (f"The campaign is {health['label']}, with a health score of {health['health_score']} [D1]. "
            f"{health['critical_pain_points']} pain points are critical (severity 4 or 5) [D1].")
    model.replies = [tool_reply("campaign_health"), answer(text)]
    out = ask(demo, "Which problem matters most to our customers, and how healthy is the campaign?")  # words the first search finds
    assert not out["refused"] and not out["retried"] and "4 or 5" in out["answer"]


def test_an_answer_that_cites_nothing_after_a_data_lookup_is_asked_for_its_markers(demo, model):
    theme, mentions = top_theme(demo)

    def cited(messages, tools):
        assert messages[-1]["content"] == api.CITE_DATA_NOTE and tools is None
        return answer(f"{theme} has {mentions} mentions [D1].")

    model.replies = [tool_reply("theme_stats"), answer(f"{theme} has {mentions} mentions."), cited]
    out = ask(demo, "Which problem matters most to our customers?")
    assert not out["refused"] and out["retried"] and str(mentions) in out["answer"]


def test_a_quote_that_is_not_found_still_gets_the_quote_note(demo, model):
    def again(messages, tools):
        assert messages[-1]["content"] == cl.RETRY_NOTE
        return answer(None)

    model.replies = [tool_reply("theme_stats"), answer("Customers hate it.", [{"n": 1, "quote": "words nobody wrote"}]), again]
    out = ask(demo, "Which problem matters most to our customers?")
    assert out["refused"] and out["retried"]


def test_an_empty_answer_after_a_data_lookup_gets_one_retry(demo, model):
    theme, mentions = top_theme(demo)

    def again(messages, tools):
        assert messages[-1]["content"] == api.DATA_NOTE and tools is None
        return answer(f"{theme} has {mentions} mentions [D1].")

    model.replies = [tool_reply("theme_stats"), answer(None), again]
    out = ask(demo, "Which problem matters most to our customers?")
    assert not out["refused"] and out["retried"] and str(mentions) in out["answer"] and model.offered == [True, True, False]


def test_an_unreadable_reply_after_a_data_lookup_gets_the_retry_and_may_still_refuse(demo, model):
    unreadable = Completion("not json at all", "groq-fast", "gpt-oss", 900, 60, 700)
    model.replies = [tool_reply("get_roadmap", lane="now"), unreadable, answer(None)]
    out = ask(demo, "What's in Now?")
    assert out["refused"] and out["reason"] == "unreadable_reply" and out["retried"] and model.offered == [True, True, False]


def test_an_empty_answer_without_a_data_lookup_is_refused_without_a_retry(demo, model):
    model.replies = [answer(None)]
    out = ask(demo, "What do customers say about dark mode?")
    assert out["refused"] and out["reason"] == "not_in_sources" and not out["retried"] and model.offered == [True]


def test_quotes_found_by_a_tool_are_cited_and_checked(demo, model):
    def cite(messages, tools):
        result = messages[-1]["content"]  # the list_pain_points result: data, then the quotes as numbered sources
        n = data(result)["pain_points"][0]["quote_source"]
        quote = result.split(f'<source n="{n}"')[1].split(">\n", 1)[1].split("\n</source>")[0]
        return answer(f"Customers say exports time out [{n}].", [{"n": n, "quote": quote}])

    model.replies = [tool_reply("list_pain_points", theme="Report exports time out", limit=2), cite]
    out = ask(demo, "Show me what customers say about export timeouts")
    assert not out["refused"] and out["citations"][0]["verified"] and len(out["retrieved"]) >= 2


def test_when_no_provider_can_use_tools_chat_answers_from_the_first_search(demo, model):
    def plain(messages, tools):
        assert tools is None and "search_sources" not in messages[0]["content"]
        return answer(None)

    model.replies = [AllProvidersFailed(["groq-fast: HTTP 400", "gemini: HTTP 503"]), plain]
    out = ask(demo, "What do customers say about exports?")
    assert out["tools_used"] == [] and model.offered == [True, False]


def test_a_narrowed_question_never_offers_tools(demo, model):
    question = "What do customers say about exports?"
    # A source the narrowed search can find: most sources that mention exports have no passage the keyword search
    # returns for this question, and chat refuses those before asking the model at all (#338).
    hits = demo.client.get("/api/v1/search", params={"campaign_id": str(demo.campaign), "q": question}).json()
    source = hits[0]["resource_id"]
    model.replies = [answer(None)]
    out = ask(demo, question, source_ids=[source])
    assert model.offered == [False] and out["refused"] and out["reason"] == "not_in_sources"


def test_tools_can_be_switched_off(demo, model, monkeypatch):
    monkeypatch.setattr(api, "get_settings", lambda: settings.model_copy(update={"chat_tools": False}))
    model.replies = [answer(None)]
    ask(demo, "What do customers say about exports?")
    assert model.offered == [False]
