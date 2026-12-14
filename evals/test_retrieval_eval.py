r"""Tests for the local retrieval eval. Run from backend/:

    .\.venv\Scripts\python.exe -m pytest ..\evals\test_retrieval_eval.py -q

The pure tests need nothing. The database test needs DATABASE_URL and DATABASE_URL_ADMIN and is skipped without them.
"""

import pathlib
import sys
from uuid import uuid4

import psycopg
import pytest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "backend"))
sys.path.insert(0, str(HERE))

from app.core import database  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.demo import load_definition, load_demo, text_key  # noqa: E402
from build_eval_embeddings import load_cache, load_questions, wanted_texts  # noqa: E402
from metrics import SHORT_MESSAGE_CHARS, Summary, expanded_query, negative_summary, outcome  # noqa: E402
from retrieval_variants import VARIANTS, Query, keyword_query_fixed  # noqa: E402

settings = get_settings()
needs_db = pytest.mark.skipif(
    not (settings.database_url and settings.database_url_admin), reason="DATABASE_URL and DATABASE_URL_ADMIN are not set")

CATEGORIES = {"paraphrase", "exact_term", "acronym_or_alias", "title_only", "malay", "cross_lingual", "typo", "vague", "follow_up", "negative", "related", "hard"}


# ---------------------------------------------------------------- metrics

def test_outcome_finds_the_first_expected_source():
    o = outcome(["r3", "g1"], ["g9", "g1", "r3"])
    assert o.rank == 2 and o.hit(2) and not o.hit(1) and o.reciprocal_rank == 0.5


def test_outcome_when_nothing_expected_is_returned():
    o = outcome(["r3"], ["a", "b"])
    assert o.rank is None and not o.hit(8) and o.reciprocal_rank == 0.0 and o.returned == 2


def test_summary_rates_and_mrr():
    s = Summary()
    s.add(outcome(["a"], ["a"]))         # rank 1
    s.add(outcome(["a"], ["x", "x", "a"]))  # rank 3
    s.add(outcome(["a"], ["x"]))         # miss
    assert s.items == 3 and s.rate(1) == pytest.approx(1 / 3) and s.rate(3) == pytest.approx(2 / 3)
    assert s.mrr == pytest.approx((1 + 1 / 3) / 3)


def test_negative_summary_counts_empty_results_and_averages_the_best_scores():
    r = negative_summary([0, 8, 8], [None, 0.6, 0.7])
    assert r["returned_nothing"] == 1 and r["items"] == 3 and r["mean_top_similarity"] == pytest.approx(0.65)


def test_short_messages_borrow_the_previous_question_and_long_ones_do_not():
    assert expanded_query("why?", "What about exports?") == "What about exports?\nwhy?"
    assert expanded_query("why?", None) == "why?"
    long = "x" * SHORT_MESSAGE_CHARS
    assert expanded_query(long, "earlier") == long


def test_keyword_query_fixed_keeps_ticket_numbers_but_still_blocks_syntax():
    assert keyword_query_fixed("What did support ticket 5130 say?") == "support | ticket | 5130 | say"
    assert keyword_query_fixed("drop; table users -- (x) | & ! :*") == "drop | table | users"
    assert keyword_query_fixed("ab 12") is None


# ---------------------------------------------------------------- the question file

def test_every_question_has_a_known_category_a_unique_id_and_real_sources():
    keys = {r["key"] for r in load_definition()["resources"]}
    questions = load_questions()
    assert len({q["id"] for q in questions}) == len(questions)
    for q in questions:
        assert q["category"] in CATEGORIES, q["id"]
        assert set(q["expected"]) <= keys, q["id"]
        assert (q["category"] == "negative") == (q["expected"] == []), q["id"]
        assert (q["category"] == "follow_up") == bool(q.get("previous")), q["id"]


def test_every_category_is_covered():
    assert {q["category"] for q in load_questions()} == CATEGORIES


def test_every_question_text_has_a_cached_vector():
    cache = load_cache()
    missing = [t for t in wanted_texts(load_questions()) if text_key(t) not in cache]
    assert not missing, f"run build_eval_embeddings.py: {len(missing)} texts have no vector"


# ---------------------------------------------------------------- the variants, on the database

@needs_db
def test_variants_find_an_exact_ticket_number_and_stay_inside_the_campaign():
    database.init_pool()
    user, workspace = uuid4(), None
    cache = load_cache()
    try:
        with database.user_tx(user) as conn:
            workspace = conn.execute("select create_workspace('Eval test', 'Eval', 'SaaS') as id").fetchone()["id"]
            first = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'A') returning id", (workspace,)).fetchone()["id"]
            other = conn.execute("insert into campaigns (workspace_id, name) values (%s, 'B') returning id", (workspace,)).fetchone()["id"]
            load_demo(conn, first)
            load_demo(conn, other)
            by_content = {r["content"]: r["key"] for r in load_definition()["resources"]}
            keys = {r["id"]: by_content[r["content"]] for r in conn.execute("select id, content from resources where campaign_id = %s", (first,)).fetchall()}
            other_ids = {r["id"] for r in conn.execute("select id from resources where campaign_id = %s", (other,)).fetchall()}

            question = next(q for q in load_questions() if q["id"] == "q10")  # "What did support ticket 5130 say?" -> r8
            text = question["question"]
            query = Query(text, cache[text_key(text)], text, cache[text_key(text)])
            for name in ("portfolio", "portfolio_keyword", "synapsed_fixed"):
                results = VARIANTS[name](conn, first, query)
                assert results, name
                assert not {r.resource_id for r in results} & other_ids, f"{name} leaked another campaign"
                assert keys[results[0].resource_id] == "r8", name
            floor = VARIANTS["portfolio_vector"](conn, first, Query("zzz", [1.0] + [0.0] * 767, "zzz", [1.0] + [0.0] * 767))
            assert floor == []  # a vector far from everything is cut by the 0.55 cosine floor
    finally:
        if workspace is not None:
            with psycopg.connect(settings.database_url_admin) as admin:
                admin.execute("delete from workspaces where id = %s", (workspace,))
        database.close_pool()
