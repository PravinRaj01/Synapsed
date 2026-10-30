"""The executive report: the maths in plain tests, then the endpoint on a real Neon database with the model faked.
Skipped (the database part) unless DATABASE_URL and DATABASE_URL_ADMIN are set. The test workspace is deleted afterwards."""

import json
from uuid import uuid4

import psycopg
import pytest

from ai_pipeline import executive
from ai_pipeline.providers import Completion
from app.api import executive as executive_api
from app.core import database
from app.core.auth import AuthUser, current_user
from app.main import app

from tests.test_report_api import settings, world  # noqa: F401  (a campaign with sources, themes, insights and two cards)

needs_db = pytest.mark.skipif(
    not (settings.database_url and settings.database_url_admin),
    reason="DATABASE_URL and DATABASE_URL_ADMIN are not set",
)


def row(sentiment, severity):
    return {"sentiment": sentiment, "severity": severity}


def test_health_score_counts_negatives_by_severity():
    assert executive.health_score([]) == {"score": None, "label": None, "insights": 0, "negative": 0, "weighted_negative": 0.0}
    calm = executive.health_score([row("positive", 5), row("neutral", 5)])
    assert (calm["score"], calm["label"]) == (100, "Healthy")
    worst = executive.health_score([row("negative", 5)] * 4)
    assert (worst["score"], worst["label"]) == (0, "At risk")
    mixed = executive.health_score([row("negative", 4), row("negative", 5), row("neutral", 2), row("positive", 3)])
    assert (mixed["score"], mixed["negative"], mixed["weighted_negative"], mixed["label"]) == (55, 2, 1.8, "Needs attention")
    assert executive.health_score([row("negative", 1)] * 5 + [row("positive", 3)] * 5)["score"] == 90  # mild complaints barely move it


def test_quadrants_split_at_six():
    assert [executive.quadrant(i, e) for i, e in ((10, 6), (6, 5), (5, 6), (1, 1))] == ["quick_win", "big_bet", "fill_in", "money_pit"]


def test_outcome_states_counts_only():
    assert executive.outcome(3, 2, 4) == "Addresses 3 pain points from 2 sources, 75% of everything customers raised."
    assert executive.outcome(1, 1, 0).startswith("Addresses 1 pain point from 1 source, 0%")


def test_the_same_facts_hash_the_same_whatever_their_order():
    assert executive.input_hash({"a": 1, "b": [2]}) == executive.input_hash({"b": [2], "a": 1})
    assert executive.input_hash({"a": 1}) != executive.input_hash({"a": 2})


def reply(text):
    return Completion(json.dumps({"narrative": text}), "gemini", "flash-lite", 200, 60, 700)


@pytest.fixture
def model(monkeypatch):
    """The summary model: counts its calls and says whatever `say` is set to."""
    box = type("Model", (), {"calls": 0, "say": "Customers mostly raised Slow export with 3 mentions. The health score is 55 across 4 pain points from 2 sources."})()

    def call(messages):
        box.calls += 1
        return reply(box.say)

    monkeypatch.setattr(executive_api, "call_llm", call)
    return box


def report(world):
    return world.get(f"/api/v1/campaigns/{world.world.campaign}/executive-report")


@needs_db
def test_the_report_has_numbers_health_themes_matrix_and_plan(world, model):
    body = report(world).json()
    assert body["campaign"] == "C"
    assert body["numbers"] == {"sources": 2, "insights": 4, "themes": 2, "critical": 2, "feature_requests": 1, "segments": 2, "roadmap_items": 2}
    assert (body["health"]["score"], body["health"]["label"], body["health"]["negative"]) == (55, "Needs attention", 2)
    assert "severity" in body["health"]["formula"]
    export, onboard = body["top_themes"]
    assert (export["label"], export["frequency"], export["business_impact"], export["sources"], export["quotes"]) == ("Slow export", 3, 100.0, 2, 3)
    assert (export["recommendation"], export["detail"], export["confidence_score"], export["horizon"]) == ("Fix export", "Make export fast", 5, "now")
    assert (onboard["sources"], onboard["quotes"], onboard["confidence_score"]) == (1, 1, 4)
    assert {(m["title"], m["quadrant"]) for m in body["matrix"]} == {("Fix export", "big_bet"), ("Metric glossary", "fill_in")}
    assert [q["label"] for q in body["quadrants"]] == ["Quick wins", "Big bets", "Fill-ins", "Money pits"]
    assert [p["title"] for p in body["plan"]["now"]] == ["Fix export"] and body["plan"]["next"] == []
    assert body["plan"]["now"][0]["outcome"] == "Addresses 3 pain points from 2 sources, 75% of everything customers raised."
    assert body["summary"].startswith("Customers mostly raised Slow export")


@needs_db
def test_the_summary_is_reused_until_the_data_changes(world, model):
    w = world.world
    assert report(world).json()["summary"] and model.calls == 1
    assert report(world).json()["summary"] and model.calls == 1  # same facts: no second model call
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("insert into insights (campaign_id, theme_id, summary_text, severity) values (%s, %s, 'another', 3)", (w.campaign, w.t_export))
    model.say = "Customers mostly raised Slow export with 3 mentions. The health score is 64 across 5 pain points from 2 sources."
    assert "64" in report(world).json()["summary"] and model.calls == 2  # the facts changed, so it was written again


@needs_db
def test_a_summary_with_an_invented_figure_is_left_out_and_tried_again(world, model):
    model.say = "Customers are 87% happier and the score is 55."
    assert report(world).json()["summary"] is None and model.calls == 1
    assert report(world).json()["summary"] is None and model.calls == 2  # nothing was stored, so the next visit tries again


@needs_db
def test_an_empty_campaign_has_no_score_and_no_summary(world, model):
    w = world.world
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from insights where campaign_id = %s", (w.campaign,))
        admin.execute("delete from roadmap_items where campaign_id = %s", (w.campaign,))
    body = report(world).json()
    assert body["health"]["score"] is None and body["summary"] is None and model.calls == 0
    assert body["matrix"] == [] and body["plan"] == {"now": [], "next": [], "later": []}


@needs_db
def test_someone_elses_campaign_is_not_found(world, model):
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    assert report(world).status_code == 404 and model.calls == 0


@needs_db
def test_the_report_lists_personas_only_when_there_are_some(world, model):
    w = world.world
    assert report(world).json()["personas"] == []
    with database.user_tx(w.who.id) as conn:
        conn.execute("insert into personas (campaign_id, segment_id, name, description, attributes) values (%s, %s, 'The Finance Admin', 'Closes the books.', %s)",
                     (w.campaign, w.seg["Enterprise"], json.dumps({"frustrations": ["Slow exports", "CSV merging", "Third one"]})))
        conn.execute("insert into personas (campaign_id, segment_id, name, description, attributes) values (%s, null, 'Unattached', 'No segment.', '{}')", (w.campaign,))
    personas = report(world).json()["personas"]
    assert len(personas) == 1  # a persona without a segment has no figures to show
    assert (personas[0]["name"], personas[0]["segment"], personas[0]["pain_points"], personas[0]["share"]) == ("The Finance Admin", "Enterprise", 2, 50)
    assert personas[0]["frustrations"] == ["Slow exports", "CSV merging"]


def refresh(world):
    return world.post(f"/api/v1/campaigns/{world.world.campaign}/executive-report/refresh")


@needs_db
def test_refresh_writes_the_summary_again_even_when_the_data_is_unchanged(world, model):
    assert report(world).json()["summary"] and model.calls == 1
    model.say = "Customers mostly raised Slow export with 3 mentions. The health score is 55 and the plan has 1 item to do now."
    body = refresh(world).json()
    assert model.calls == 2 and body["summary"] == model.say  # same facts, written again
    assert report(world).json()["summary"] == model.say and model.calls == 2  # and kept for the next visit
    assert body["numbers"]["insights"] == 4  # the numbers are the same report


@needs_db
def test_refresh_keeps_the_stored_summary_when_the_new_one_is_rejected(world, model):
    first = report(world).json()["summary"]
    model.say = "Customers are 87% happier and the score is 55."
    assert refresh(world).json()["summary"] == first and model.calls == 2
    assert report(world).json()["summary"] == first and model.calls == 2


@needs_db
def test_only_an_owner_or_pm_can_refresh(world, model):
    w = world.world
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("update workspace_members set role = 'viewer' where user_id = %s", (w.who.id,))
    assert refresh(world).status_code == 403 and model.calls == 0
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    assert refresh(world).status_code == 404 and model.calls == 0
