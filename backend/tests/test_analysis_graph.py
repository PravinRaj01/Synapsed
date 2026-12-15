"""The analysis graph against a real Neon database, with the LLM and embeddings faked.

Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set. Test workspaces are deleted afterwards.
"""

import json
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import psycopg
import pytest
from pgvector import Vector

from ai_pipeline.analysis.graph import build_graph, run_analysis
from ai_pipeline.analysis.nodes import _said_at
from ai_pipeline.analysis.options import AnalysisOptions
from ai_pipeline.analysis.state import Deps
from ai_pipeline.analysis.trace import DbTrace
from ai_pipeline.providers import AllProvidersFailed, Completion
from app.core import database
from app.core.config import get_settings
from app.ingestion.chunking import chunk_text

settings = get_settings()
pytestmark = pytest.mark.skipif(
    not (settings.database_url and settings.database_url_admin),
    reason="DATABASE_URL and DATABASE_URL_ADMIN are not set",
)

UNIT = [1.0] + [0.0] * 767

INTERVIEW = (
    "Interviewer: How do you handle reporting?\n"
    "Maya: Every month I export four CSV files and stitch them together in a spreadsheet, which takes me most of a "
    "day. The export also times out whenever an account has more than ten thousand rows.\n"
    "Maya: Otherwise the team is great and the new layout looks nice."
) * 1
MALAY = (
    "Aisyah: Fungsi eksport sering gagal apabila akaun mempunyai lebih sepuluh ribu baris. "
    "Pekerja baharu sukar belajar kerana tiada satu tempat yang menerangkan semua metrik kami."
)
PRAISE = "Farid: Support team pun responsive, everything works fine for us. Love the new layout, very clean design."


def item(quote, summary, **kw):
    return {"kind": "pain_point", "pain_point": summary, "quote": quote, "use_case": "monthly reporting",
            "severity": 4, "sentiment": "negative", **kw}


REPLIES = {
    "export four CSV": {"items": [
        item("Every month I export four CSV files and stitch them together in a spreadsheet", "Monthly reports need manual CSV merging"),
        item("The export also times out whenever an account has more than ten thousand rows", "Export times out on large accounts"),
        item("Nobody at the company ever replies to my emails about this", "Invented quote that is not in the text"),
    ]},
    "Fungsi eksport": {"items": [
        item("Fungsi eksport sering gagal apabila akaun mempunyai lebih sepuluh ribu baris", "Export fails on large accounts"),
        item("pekerja baharu sukar belajar kerana tiada satu tempat", "New staff struggle to learn the metrics", kind="feature_request", severity=3),
    ]},
    "Support team": {"items": []},
}


class FakeLlm:
    def __init__(self, fail_on=()):
        self.calls, self.fail_on, self.theme_calls = [], fail_on, 0
        self.naming_payload: list[dict] = []

    def __call__(self, messages, language):
        text = messages[-1]["content"]
        if messages[0]["content"].startswith("You name themes"):  # theme naming: one call for all new themes
            self.theme_calls += 1
            themes = json.loads(text)["themes"]
            self.naming_payload = themes
            return Completion(json.dumps({"themes": [
                {"id": t["id"], "label": f"Theme: {t['pain_points'][0][:30]}", "description": "Customers struggle here."} for t in themes
            ]}), "gemini", "flash-lite", 200, 60, 700)
        if messages[0]["content"].startswith("You plan roadmap items"):  # roadmap cards: title, description and ease
            self.theme_calls += 1
            self.planned_with = json.loads(text)["product"]
            return Completion(json.dumps({"items": [
                {"id": t["id"], "title": f"Fix: {t['theme'][:30]}", "description": "The product would handle this.", "ease": 7}
                for t in json.loads(text)["themes"]]}), "gemini", "flash-lite", 200, 40, 600)
        self.calls.append(language)
        for needle in self.fail_on:
            if needle in text:
                raise AllProvidersFailed(["gemini: HTTP 429", "groq-fast: HTTP 503"])
        for needle, reply in REPLIES.items():
            if needle in text:
                return Completion(json.dumps(reply), "gemini", "flash-lite", 400, 120, 1100, failed_before=["groq-fast: HTTP 429"])
        raise AssertionError("unexpected text")


class Recorder:
    def __init__(self):
        self.events = []

    def __call__(self, node, status, **details):
        self.events.append((node, status, details))

    def statuses(self, node):
        return [s for n, s, _ in self.events if n == node]


def no_agent(messages, tools):
    raise AssertionError("the grey-zone agent should not be needed here")


def deps(llm=None, embed=None, llm_tools=None):
    rec = Recorder()
    return Deps(llm=llm or FakeLlm(), embed=embed or (lambda texts: [UNIT for _ in texts]), trace=rec,
                llm_tools=llm_tools or no_agent), rec


@pytest.fixture
def world():
    database.init_pool()
    user = uuid4()
    with database.user_tx(user) as conn:  # committed before the test runs
        ws = conn.execute("select create_workspace('Graph test', 'Acme', 'SaaS') as id").fetchone()["id"]
        cid = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'C') returning id", (ws,)).fetchone()["id"]
        seg = conn.execute(
            "insert into segments (campaign_id, name, tier, weight) values (%s, 'Enterprise', 'enterprise', 3) returning id", (cid,)
        ).fetchone()["id"]

    def resource(text, status="approved", language="en", segment=None, analyzed=False):
        with database.user_tx(user) as conn:
            rid = conn.execute(
                """insert into resources (campaign_id, title, source_type, content, content_hash, status, language,
                                          segment_id, analyzed_at)
                   values (%s, 't', 'transcript', %s, %s, %s, %s, %s, case when %s then now() end) returning id""",
                (cid, text, uuid4().hex, status, language, segment, analyzed),
            ).fetchone()["id"]
            for c in chunk_text(text, size=240, overlap=120):  # overlap longer than a quote, as in production
                conn.execute(
                    "insert into resource_chunks (resource_id, chunk_index, content, start_offset, end_offset, embedding) "
                    "values (%s, %s, %s, %s, %s, %s)", (rid, c.index, c.content, c.start, c.end, Vector(UNIT)),
                )
        return str(rid)

    yield SimpleNamespace(user=user, campaign=str(cid), segment=seg, resource=resource)
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from workspaces where id = %s", (ws,))
    database.close_pool()


def q(user, sql, *params):
    with database.user_tx(user) as conn:
        return conn.execute(sql, params).fetchall()


def test_full_run_stores_insights_with_exact_citations(world):
    rid = world.resource(INTERVIEW, segment=world.segment)
    d, rec = deps()
    state = run_analysis(world.user, world.campaign, deps=d)

    assert state["resource_ids"] == [rid] and state["errors"] == []
    rows = q(world.user, "select i.*, c.start_offset s, c.end_offset e, c.text_snippet, c.chunk_id from insights i "
                         "join citations c on c.insight_id = i.id order by c.start_offset")
    assert [r["summary_text"] for r in rows] == ["Monthly reports need manual CSV merging", "Export times out on large accounts"]
    for r in rows:  # the citation points at the exact words in the stored text
        assert INTERVIEW[r["s"] : r["e"]] == r["text_snippet"]
        assert r["segment_id"] == world.segment and r["kind"] == "pain_point" and r["severity"] == 4
        assert r["chunk_id"] is not None and float(r["confidence_score"]) == 1.0
        assert len(r["embedding"].to_list()) == 768
    chunk = q(world.user, "select start_offset, end_offset from resource_chunks where id = %s", rows[0]["chunk_id"])[0]
    assert chunk["start_offset"] <= rows[0]["s"] and rows[0]["e"] <= chunk["end_offset"]  # the whole quote is in that chunk
    assert q(world.user, "select analyzed_at from resources where id = %s", rid)[0]["analyzed_at"] is not None


def test_a_quote_from_a_dated_spreadsheet_row_takes_that_row_s_date(world):
    sheet = ("Row 2 (6 Jan 2025): Every month I export four CSV files and stitch them together in a spreadsheet.\n"
             "Row 3: The export also times out whenever an account has more than ten thousand rows.")
    world.resource(sheet)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    rows = q(world.user, "select i.occurred_at, i.created_at from insights i join citations c on c.insight_id = i.id "
                         "order by c.start_offset")
    assert rows[0]["occurred_at"] == datetime(2025, 1, 6, 12, tzinfo=timezone.utc)  # what the customer said, and when
    assert rows[1]["occurred_at"] == rows[1]["created_at"]  # an undated row is dated by the run, as before


def test_a_row_dated_in_the_future_is_dated_by_the_run_instead():
    text = "Row 2 (6 Jan 2052): The export times out"
    assert _said_at(text, text.index("The")) is None
    text = "Row 2 (6 Jan 2025): The export times out"
    assert _said_at(text, text.index("The")) == datetime(2025, 1, 6, 12, tzinfo=timezone.utc)


def test_invented_quotes_never_become_insights(world):
    world.resource(INTERVIEW)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    summaries = [r["summary_text"] for r in q(world.user, "select summary_text from insights")]
    assert "Invented quote that is not in the text" not in summaries and len(summaries) == 2


def test_loosely_copied_quotes_are_matched_with_lower_confidence(world):
    world.resource(MALAY, language="id")
    run_analysis(world.user, world.campaign, deps=deps()[0])
    rows = q(world.user, "select i.summary_text, i.kind, i.confidence_score, c.text_snippet from insights i "
                         "join citations c on c.insight_id = i.id order by c.start_offset")
    assert [float(r["confidence_score"]) for r in rows] == [1.0, 0.9]  # second quote differed in case
    assert rows[1]["kind"] == "feature_request" and rows[1]["text_snippet"] in MALAY  # stored text is the source's own


def test_language_reaches_the_provider_chain(world):
    world.resource(MALAY, language="id")
    llm = FakeLlm()
    run_analysis(world.user, world.campaign, deps=deps(llm)[0])
    assert llm.calls == ["id"]


def test_selection_skips_staged_analysed_and_other_campaigns_resources(world):
    wanted = world.resource(INTERVIEW)
    world.resource(MALAY, status="staged")
    world.resource(PRAISE, analyzed=True)
    state = run_analysis(world.user, world.campaign, deps=deps()[0])
    assert state["resource_ids"] == [wanted]


def test_only_resources_restricts_the_run(world):
    first, second = world.resource(INTERVIEW), world.resource(MALAY, language="id")
    state = run_analysis(world.user, world.campaign, resource_ids=[second], deps=deps()[0])
    assert state["resource_ids"] == [second]
    assert q(world.user, "select analyzed_at from resources where id = %s", first)[0]["analyzed_at"] is None


def test_nothing_to_analyse_stops_before_extraction(world):
    d, rec = deps()
    state = run_analysis(world.user, world.campaign, deps=d)
    assert state["resource_ids"] == [] and rec.statuses("extract") == [] and rec.statuses("embed") == []


def test_a_resource_with_no_pain_points_is_still_marked_analysed(world):
    rid = world.resource(PRAISE)
    state = run_analysis(world.user, world.campaign, deps=deps()[0])
    assert state["items"] == [] and state["insight_ids"] == []
    assert q(world.user, "select analyzed_at from resources where id = %s", rid)[0]["analyzed_at"] is not None


def test_a_failing_resource_is_skipped_and_picked_up_by_the_next_run(world):
    good, bad = world.resource(INTERVIEW), world.resource(MALAY, language="id")
    state = run_analysis(world.user, world.campaign, deps=deps(FakeLlm(fail_on=("Fungsi eksport",)))[0])
    assert [e["resource_id"] for e in state["errors"]] == [bad] and state["errors"][0]["stage"] == "extract"
    assert "HTTP 429" in state["errors"][0]["error"]
    done = {str(r["id"]): r["analyzed_at"] is not None for r in q(world.user, "select id, analyzed_at from resources")}
    assert done == {good: True, bad: False}

    again = run_analysis(world.user, world.campaign, deps=deps()[0])  # providers recovered
    assert again["resource_ids"] == [bad] and again["errors"] == []
    assert q(world.user, "select count(*) as n from resources where analyzed_at is null")[0]["n"] == 0


def test_an_embedding_failure_stores_nothing_for_that_resource(world):
    rid = world.resource(INTERVIEW)

    def broken(_texts):
        raise RuntimeError("embedding quota")

    state = run_analysis(world.user, world.campaign, deps=deps(embed=broken)[0])
    assert state["errors"][0]["stage"] == "embed"
    assert q(world.user, "select count(*) as n from insights")[0]["n"] == 0
    assert q(world.user, "select count(*) as n from citations")[0]["n"] == 0
    assert q(world.user, "select analyzed_at from resources where id = %s", rid)[0]["analyzed_at"] is None


def test_every_llm_call_is_recorded_in_telemetry(world):
    world.resource(INTERVIEW)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    row = q(world.user, "select * from telemetry_logs")[0]
    assert row["model_used"] == "gemini:flash-lite" and row["tokens_processed"] == 520
    assert row["action_type"] == "extraction" and row["fallback_from"] == "groq-fast: HTTP 429"


def test_trace_reports_each_node_and_each_llm_call(world):
    world.resource(INTERVIEW)
    d, rec = deps()
    run_analysis(world.user, world.campaign, deps=d)
    assert rec.statuses("select") == ["running", "done"] and rec.statuses("embed") == ["running", "done"]
    assert rec.statuses("extract") == ["running", "done", "done"]  # started, one LLM call, finished
    call = next(details for n, s, details in rec.events if n == "extract" and details.get("model_used"))
    assert call["model_used"] == "gemini:flash-lite" and call["tokens"] == 520 and "TEXT:" in call["prompt"]
    assert call["input"] == {"fallback_from": ["groq-fast: HTTP 429"]}  # the provider the chain moved past is on record


def test_db_trace_persists_events_for_the_laboratory(world):
    world.resource(INTERVIEW)
    d, _ = deps()
    run_id = str(uuid4())
    d.trace = DbTrace(world.user, world.campaign, run_id)
    run_analysis(world.user, world.campaign, deps=d, run_id=run_id)
    rows = q(world.user, "select node, status, model_used, tokens, prompt from agent_runs where run_id = %s order by created_at", run_id)
    assert [(r["node"], r["status"]) for r in rows] == [
        ("select", "running"), ("select", "done"), ("extract", "running"), ("extract", "done"),
        ("extract", "done"), ("embed", "running"), ("embed", "done"),
        ("cluster", "running"), ("cluster", "done"), ("name_themes", "running"), ("name_themes", "done"),
        ("name_themes", "done"), ("score", "running"), ("score", "done"), ("roadmap", "running"), ("roadmap", "done"),
        ("roadmap", "done"),
    ]  # naming and the roadmap plan each record their model call, like extraction
    assert [r["node"] for r in rows if r["model_used"]] == ["extract", "name_themes", "roadmap"]
    call = next(r for r in rows if r["model_used"])
    assert call["tokens"] == 520 and call["prompt"].startswith("TEXT:")


def test_another_user_cannot_analyse_the_campaign(world):
    world.resource(INTERVIEW)
    state = run_analysis(uuid4(), world.campaign, deps=deps()[0])
    assert state["resource_ids"] == []
    assert q(world.user, "select count(*) as n from insights")[0]["n"] == 0


def test_a_second_run_finds_nothing_new(world):
    world.resource(INTERVIEW)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    assert run_analysis(world.user, world.campaign, deps=deps()[0])["resource_ids"] == []


def test_chunk_choice_prefers_a_chunk_holding_the_whole_quote_then_the_one_covering_most_of_it():
    from ai_pipeline.analysis.nodes import _chunk_for

    chunks = [
        {"id": "a", "start_offset": 0, "end_offset": 100},
        {"id": "b", "start_offset": 80, "end_offset": 180},
        {"id": "c", "start_offset": 160, "end_offset": 260},
    ]
    assert _chunk_for(chunks, 85, 150) == "b"  # b holds all of it, a does not
    assert _chunk_for(chunks, 10, 60) == "a"
    assert _chunk_for(chunks, 90, 190) == "b"  # nothing holds it all: b covers 90 of its 100 characters, a only 10
    assert _chunk_for(chunks, 300, 320) is None
    assert _chunk_for([], 0, 10) is None


# ---------------------------------------------------------------- themes, scoring and roadmap

def vector_at(angle_degrees, axis=0):
    """A unit vector in the plane of `axis` and axis+1: the cosine between two of these is cos(angle difference)."""
    import math

    v = [0.0] * 768
    v[axis], v[axis + 1] = math.cos(math.radians(angle_degrees)), math.sin(math.radians(angle_degrees))
    return v


PAIN_VECTORS = {
    "Monthly reports need manual CSV merging": vector_at(0),
    "Export times out on large accounts": vector_at(18.2),  # 0.95 from the first: joins by threshold
    "Export fails on large accounts": vector_at(50),  # 0.85 from the nearest: the grey zone
    "New staff struggle to learn the metrics": vector_at(0, axis=4),  # unrelated: a new theme
}


def embed_by_text(texts):
    return [PAIN_VECTORS[t] for t in texts]


def themes_of(world):
    return {r["summary_text"]: r["theme_id"] for r in q(world.user, "select summary_text, theme_id from insights")}


def join_first_candidate(messages, tools):
    """A scripted agent that joins the first candidate it is shown."""
    from ai_pipeline.providers import ToolCall

    shown = json.loads(messages[1]["content"])
    args = {"theme_id": shown["candidates"][0]["theme_id"]}
    return Completion("", "gemini", "flash-lite", 150, 25, 800, tool_calls=[ToolCall("c1", "append_pain_point", args, json.dumps(args))])


def test_run_creates_one_named_theme_with_scores_and_a_roadmap_item(world):
    world.resource(INTERVIEW, segment=world.segment)
    llm = FakeLlm()
    state = run_analysis(world.user, world.campaign, deps=deps(llm=llm)[0])

    assert state["errors"] == [] and state["themed_insights"] == 2 and state["cluster_methods"] == {"threshold": 2}
    themes = q(world.user, "select * from themes")
    assert len(themes) == 1
    theme = themes[0]
    assert theme["label"] == "Theme: Export times out on large acco" and theme["description"] == "Customers struggle here."  # named from its first pain point, in the order the namer is shown them (see below)
    assert theme["frequency"] == 2 and float(theme["business_impact"]) == 100.0  # the only theme is the strongest
    assert {r["theme_id"] for r in q(world.user, "select theme_id from insights")} == {theme["id"]}
    item = q(world.user, "select * from roadmap_items")[0]
    # impact 10; confidence 4 = 0.8 (one source) + 0.6 (two mentions) + 3.0 (identical vectors); ease 7 from the model
    assert (item["theme_id"], item["horizon"], item["impact_score"], item["confidence_score"], item["ease_score"]) == (
        theme["id"], "now", 10, 4, 7)
    assert item["ice_score"] == 280
    assert item["title"] == "Fix: Theme: Export times out on lar" and item["description"] == "The product would handle this."  # product framed, not the theme label
    assert llm.theme_calls == 2  # one naming call and one planning call, however many themes


def test_grey_zone_goes_to_the_agent_and_unrelated_pain_goes_to_a_new_theme(world):
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")
    d, rec = deps(embed=embed_by_text, llm_tools=join_first_candidate)
    state = run_analysis(world.user, world.campaign, deps=d)

    assert state["errors"] == [] and state["cluster_methods"] == {"threshold": 3, "agent": 1}
    theme_of = themes_of(world)
    assert theme_of["Export fails on large accounts"] == theme_of["Export times out on large accounts"]  # the agent joined it
    assert theme_of["New staff struggle to learn the metrics"] != theme_of["Monthly reports need manual CSV merging"]
    assert len(q(world.user, "select id from themes")) == 2
    decide = [details for n, s, details in rec.events if n == "decide"]
    assert len(decide) == 1 and decide[0]["output"]["tool"] == "append_pain_point" and decide[0]["tokens"] == 175
    clustering_calls = q(world.user, "select tokens_processed from telemetry_logs where action_type = 'clustering'")
    assert len(clustering_calls) == 1 and clustering_calls[0]["tokens_processed"] == 175
    impacts = sorted(float(r["business_impact"]) for r in q(world.user, "select business_impact from themes"))
    assert impacts[-1] == 100.0 and impacts[0] < 100.0  # the enterprise-weighted theme outranks the other


def test_grouping_opens_about_one_transaction_per_pain_point(world, monkeypatch):
    """Each transaction costs round trips to the database; three per pain point pushed Lab 2's batches past 300 s."""
    import sys

    from ai_pipeline.analysis import theme_nodes

    real, opened = theme_nodes.user_tx, []

    def counting(user_id):
        opened.append(sys._getframe(1).f_code.co_name)
        return real(user_id)

    monkeypatch.setattr(theme_nodes, "user_tx", counting)
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")
    state = run_analysis(world.user, world.campaign, deps=deps(embed=embed_by_text, llm_tools=join_first_candidate)[0])

    assert state["errors"] == [] and state["themed_insights"] == 4
    assert opened.count("cluster_node") == 4 + 2  # one read of all four, one per pain point, one to save the last
    theme_of = themes_of(world)  # the same placements as before
    assert theme_of["Export fails on large accounts"] == theme_of["Export times out on large accounts"]
    assert len(q(world.user, "select id from themes")) == 2


def test_when_no_provider_answers_the_grey_zone_still_gets_a_decision(world):
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")

    def down(messages, tools):
        raise AllProvidersFailed(["gemini: HTTP 429", "groq-fast: HTTP 503"])

    d, rec = deps(embed=embed_by_text, llm_tools=down)
    state = run_analysis(world.user, world.campaign, deps=d)
    assert state["errors"] == [] and state["cluster_methods"] == {"threshold": 3, "fallback": 1}
    theme_of = themes_of(world)
    assert theme_of["Export fails on large accounts"] != theme_of["Export times out on large accounts"]  # 0.85 is below the midpoint
    assert any(n == "decide" and s == "error" for n, s, _ in rec.events)


def test_naming_failure_keeps_a_readable_label_and_the_run_completes(world):
    world.resource(INTERVIEW)
    base = FakeLlm()

    def llm(messages, language):
        if messages[0]["content"].startswith(("You name themes", "You plan roadmap items")):
            raise AllProvidersFailed(["gemini: HTTP 429"])
        return base(messages, language)

    state = run_analysis(world.user, world.campaign, deps=deps(llm=llm)[0])
    assert state["errors"] == []
    assert q(world.user, "select label from themes")[0]["label"] == "Export times out on large accounts"
    card = q(world.user, "select ease_score, title from roadmap_items")[0]
    assert card["ease_score"] == 5 and card["title"] == "Export times out on large accounts"  # the default estimate and the theme's own label


def test_a_later_run_adds_to_existing_themes_and_keeps_the_pms_card_where_it_is(world):
    world.resource(INTERVIEW, segment=world.segment)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    with database.user_tx(world.user) as conn:  # the PM drags the card and edits the ease
        conn.execute("update roadmap_items set horizon = 'later', ease_score = 2")

    world.resource(MALAY, language="id")
    state = run_analysis(world.user, world.campaign, deps=deps()[0])
    assert state["errors"] == [] and state["cluster_methods"] == {"threshold": 2}  # same unit vector: both join
    assert len(q(world.user, "select id from themes")) == 1
    assert q(world.user, "select frequency from themes")[0]["frequency"] == 4
    items = q(world.user, "select horizon, ease_score from roadmap_items")
    assert len(items) == 1 and items[0]["horizon"] == "later" and items[0]["ease_score"] == 2


def test_the_scoring_step_removes_a_theme_left_with_no_pain_points_and_its_card(world):
    world.resource(INTERVIEW, segment=world.segment)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    with database.user_tx(world.user) as conn:  # what "Analyse again" used to leave behind: a theme with nothing in it
        empty = conn.execute("insert into themes (campaign_id, label, color_code) values (%s, 'Emptied', '#000') returning id", (world.campaign,)).fetchone()["id"]
        conn.execute("insert into roadmap_items (campaign_id, theme_id, title, description, horizon, impact_score, confidence_score, ease_score) "
                     "values (%s, %s, 'Emptied card', 'd', 'next', 3, 3, 3)", (world.campaign, empty))

    world.resource(MALAY, language="id")
    state = run_analysis(world.user, world.campaign, deps=deps()[0])
    assert state["errors"] == [] and state["removed_themes"] == 1
    assert [r["frequency"] for r in q(world.user, "select frequency from themes")] == [4]  # the real theme is kept and scored
    titles = [r["title"] for r in q(world.user, "select title from roadmap_items")]
    assert len(titles) == 1 and "Emptied card" not in titles


def test_a_run_with_nothing_new_stops_before_clustering(world):
    world.resource(INTERVIEW)
    run_analysis(world.user, world.campaign, deps=deps()[0])
    d, rec = deps()
    state = run_analysis(world.user, world.campaign, deps=d)
    assert state["resource_ids"] == [] and not rec.statuses("cluster")


# ---------------------------------------------------------------- a run's own options

def test_a_run_can_move_the_similarity_lines_so_a_borderline_pain_point_needs_no_agent(world):
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")
    d, _ = deps(embed=embed_by_text, llm_tools=no_agent)  # the agent must not be called
    state = run_analysis(world.user, world.campaign, deps=d, options=AnalysisOptions(join_similarity=0.84, new_similarity=0.70))
    assert state["errors"] == [] and state["cluster_methods"] == {"threshold": 4}  # 0.85 now clears the join line
    theme_of = themes_of(world)
    assert theme_of["Export fails on large accounts"] == theme_of["Export times out on large accounts"]


def test_a_stricter_join_line_starts_more_themes(world):
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")
    d, _ = deps(embed=embed_by_text, llm_tools=no_agent)
    state = run_analysis(world.user, world.campaign, deps=d, options=AnalysisOptions(join_similarity=0.97, new_similarity=0.90, agent_max_steps=0))
    # The 0.95 pair is now in the grey zone (0.90 to 0.97) and the closer-line fallback joins it; the 0.85 one is below the new line.
    assert state["errors"] == [] and state["cluster_methods"] == {"threshold": 3, "fallback": 1}
    theme_of = themes_of(world)
    assert theme_of["Export times out on large accounts"] == theme_of["Monthly reports need manual CSV merging"]
    assert theme_of["Export fails on large accounts"] != theme_of["Export times out on large accounts"]
    assert len(q(world.user, "select id from themes")) == 3  # with the defaults it is 2


def test_with_the_agent_off_the_grey_zone_is_decided_by_similarity_with_no_model_call(world):
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")
    d, rec = deps(embed=embed_by_text, llm_tools=no_agent)
    state = run_analysis(world.user, world.campaign, deps=d, options=AnalysisOptions(agent_max_steps=0))
    assert state["errors"] == [] and state["cluster_methods"] == {"threshold": 3, "fallback": 1}
    assert any(n == "decide" and details.get("output", {}).get("note") == "agent switched off" for n, s, details in rec.events)


def test_a_run_can_leave_the_roadmap_alone_while_themes_are_still_scored(world):
    world.resource(INTERVIEW, segment=world.segment)
    d, _ = deps()
    state = run_analysis(world.user, world.campaign, deps=d, options=AnalysisOptions(roadmap=False))
    assert state["errors"] == [] and state["roadmap_created"] == 0 and state["roadmap_updated"] == 0
    assert q(world.user, "select id from roadmap_items") == []
    assert state["scored_themes"] == 1 and float(q(world.user, "select business_impact from themes")[0]["business_impact"]) == 100.0


def test_an_unsuitable_combination_is_refused_before_anything_runs(world):
    world.resource(INTERVIEW)
    d, _ = deps()
    with pytest.raises(ValueError, match="at least 0.02 below"):
        run_analysis(world.user, world.campaign, deps=d, options=AnalysisOptions(new_similarity=0.90))
    assert q(world.user, "select id from insights") == []  # nothing ran


def test_a_run_without_options_is_exactly_as_before(world):
    world.resource(INTERVIEW, segment=world.segment)
    world.resource(MALAY, language="id")
    d, _ = deps(embed=embed_by_text, llm_tools=join_first_candidate)
    state = run_analysis(world.user, world.campaign, deps=d)
    assert "options" not in state and state["cluster_methods"] == {"threshold": 3, "agent": 1}


# ---------------------------------------------------------------- ties: rows written together share a timestamp

def test_a_themes_pain_points_reach_the_namer_in_a_fixed_order(world):
    """Insights saved in one run get the same created_at, so ordering by it alone left their order to chance (issue #162)."""
    world.resource(INTERVIEW, segment=world.segment)
    llm = FakeLlm()
    run_analysis(world.user, world.campaign, deps=deps(llm=llm)[0])
    stamps = {r["created_at"] for r in q(world.user, "select created_at from insights")}
    assert len(stamps) == 1  # the tie that made the order arbitrary
    [shown] = llm.naming_payload
    assert shown["pain_points"] == ["Export times out on large accounts", "Monthly reports need manual CSV merging"]  # alphabetical, every time


def test_a_capped_run_picks_the_same_sources_when_they_share_a_timestamp(world):
    """Sources added together share a created_at; when a run is capped, which ones it takes must not depend on luck."""
    ids = {title: world.resource(INTERVIEW) for title in ("c", "a", "b")}
    with psycopg.connect(settings.database_url_admin) as admin:
        for title, rid in ids.items():
            admin.execute("update resources set title = %s, created_at = '2026-10-01 10:00:00+00' where id = %s", (title, rid))
    state = run_analysis(world.user, world.campaign, deps=deps()[0], max_resources=2)
    assert state["resource_ids"] == [ids["a"], ids["b"]]  # by title, then id


def _naming_llm(base, first_label, retry):
    """A model whose first naming reply uses `first_label`; `retry` is the label for the stricter second ask, or None to make it fail."""
    seen = []

    def llm(messages, language):
        system = messages[0]["content"]
        if system.startswith("You name themes"):
            themes = json.loads(messages[-1]["content"])["themes"]
            if "earlier labels" in system:
                seen.append("retry")
                if retry is None:
                    raise AllProvidersFailed(["gemini: HTTP 429"])
                return Completion(json.dumps({"themes": [{"id": t["id"], "label": retry} for t in themes]}), "gemini", "flash-lite", 100, 20, 500)
            seen.append("first")
            return Completion(json.dumps({"themes": [{"id": t["id"], "label": first_label, "description": "Customers struggle here."} for t in themes]}), "gemini", "flash-lite", 200, 60, 700)
        return base(messages, language)

    return llm, seen


def test_a_cut_off_name_from_the_model_gets_a_stricter_second_try(world):
    world.resource(INTERVIEW)
    llm, seen = _naming_llm(FakeLlm(), "An unpleasant sour smell emerges in", "Slow large exports")
    run_analysis(world.user, world.campaign, deps=deps(llm=llm)[0])
    theme = q(world.user, "select label, description from themes")[0]
    assert seen == ["first", "retry"]
    assert (theme["label"], theme["description"]) == ("Slow large exports", "Customers struggle here.")  # the first description is kept


def test_a_good_name_is_not_asked_for_twice(world):
    world.resource(INTERVIEW)
    llm, seen = _naming_llm(FakeLlm(), "Incorrect fill-level sensor", "never used")
    run_analysis(world.user, world.campaign, deps=deps(llm=llm)[0])
    assert seen == ["first"]
    assert q(world.user, "select label from themes")[0]["label"] == "Incorrect fill-level sensor"


def test_when_the_second_try_fails_too_the_name_is_a_whole_pain_point_not_a_fragment(world):
    world.resource(INTERVIEW)
    llm, seen = _naming_llm(FakeLlm(), "Support replies in English only and", None)
    run_analysis(world.user, world.campaign, deps=deps(llm=llm)[0])
    label = q(world.user, "select label from themes")[0]["label"]
    assert seen == ["first", "retry"]
    assert label in {"Export times out on large accounts", "Export fails on large accounts"} or label.startswith("Export")
    assert not label.lower().endswith((" in", " and", " of", " the", " to"))
