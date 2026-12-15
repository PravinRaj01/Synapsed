"""Notifications on a real Neon database: created after a run, once each, read per person.
Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set. The test workspace is deleted afterwards."""

from uuid import uuid4

import psycopg
import pytest

from app.api.notifications import notify_after_run
from app.core import database
from app.core.auth import AuthUser, current_user
from app.main import app

from tests.test_report_api import settings, world  # noqa: F401  (the same campaign: sources, themes, insights)

pytestmark = pytest.mark.skipif(
    not (settings.database_url and settings.database_url_admin),
    reason="DATABASE_URL and DATABASE_URL_ADMIN are not set",
)


def make_spike(w):
    """History of weeks, then four more mentions of Slow export in the last 7 days."""
    with psycopg.connect(settings.database_url_admin) as admin:
        ids = [r[0] for r in admin.execute("select id from insights where campaign_id = %s order by id", (w.campaign,)).fetchall()]
        admin.execute("update insights set created_at = now() - interval '25 days', occurred_at = now() - interval '25 days' where id = %s", (ids[3],))
        admin.execute("update insights set created_at = now() - interval '10 days', occurred_at = now() - interval '10 days' where id = %s", (ids[2],))
        for _ in range(4):
            admin.execute("insert into insights (campaign_id, theme_id, summary_text, severity) values (%s, %s, 'again', 3)", (w.campaign, w.t_export))


def clear_staged(w):
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from resources where campaign_id = %s and status = 'staged'", (w.campaign,))


def titles(world):
    return [n["title"] for n in world.get(f"/api/v1/campaigns/{world.world.campaign}/notifications").json()["items"]]


def test_a_spike_and_waiting_sources_become_notifications_once_each(world):
    w = world.world
    make_spike(w)
    clear_staged(w)
    with database.user_tx(w.who.id) as conn:
        conn.execute("insert into resources (campaign_id, title, source_type, content, content_hash, status) values (%s, 'Waiting', 'transcript', 'x', %s, 'staged')", (w.campaign, uuid4().hex))
    assert notify_after_run(w.who.id, w.campaign) == 2
    assert notify_after_run(w.who.id, w.campaign) == 0  # the same news is not announced again
    got = titles(world)
    assert any("Slow export" in t for t in got) and "1 source is waiting for your review" in got


def test_nothing_new_means_no_notifications(world):
    w = world.world
    clear_staged(w)
    assert notify_after_run(w.who.id, w.campaign) == 0
    body = world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()
    assert body == {"unread": 0, "items": []}


def test_marking_read_clears_the_count_for_that_person_only(world):
    w = world.world
    make_spike(w)
    notify_after_run(w.who.id, w.campaign)
    first = world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()
    assert first["unread"] == len(first["items"]) >= 1 and all(n["unread"] for n in first["items"])
    assert world.post("/api/v1/notifications/read").status_code == 204
    after = world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()
    assert after["unread"] == 0 and len(after["items"]) == len(first["items"]) and not any(n["unread"] for n in after["items"])
    # a teammate who has never opened the bell still sees them as new
    with psycopg.connect(settings.database_url_admin) as admin:
        ws = admin.execute("select workspace_id from campaigns where id = %s", (w.campaign,)).fetchone()[0]
        mate = uuid4()
        admin.execute("insert into workspace_members (workspace_id, user_id, role) values (%s, %s, 'researcher')", (ws, mate))
    app.dependency_overrides[current_user] = lambda: AuthUser(id=mate)
    try:
        assert world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()["unread"] == len(first["items"])
    finally:
        app.dependency_overrides[current_user] = lambda: AuthUser(id=w.who.id)


def test_clearing_hides_everything_for_that_person_only_and_new_news_shows_again(world):
    w = world.world
    make_spike(w)
    clear_staged(w)
    notify_after_run(w.who.id, w.campaign)
    first = world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()
    assert len(first["items"]) >= 1
    assert world.post("/api/v1/notifications/clear").status_code == 204
    assert world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json() == {"unread": 0, "items": []}
    # a teammate still sees every one of them
    with psycopg.connect(settings.database_url_admin) as admin:
        ws = admin.execute("select workspace_id from campaigns where id = %s", (w.campaign,)).fetchone()[0]
        mate = uuid4()
        admin.execute("insert into workspace_members (workspace_id, user_id, role) values (%s, %s, 'researcher')", (ws, mate))
    app.dependency_overrides[current_user] = lambda: AuthUser(id=mate)
    try:
        theirs = world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()
        assert len(theirs["items"]) == len(first["items"])
    finally:
        app.dependency_overrides[current_user] = lambda: AuthUser(id=w.who.id)
    # something announced afterwards shows again, as unread
    with database.user_tx(w.who.id) as conn:
        conn.execute("insert into resources (campaign_id, title, source_type, content, content_hash, status) values (%s, 'Waiting', 'transcript', 'x', %s, 'staged')", (w.campaign, uuid4().hex))
    assert notify_after_run(w.who.id, w.campaign) >= 1
    after = world.get(f"/api/v1/campaigns/{w.campaign}/notifications").json()
    assert after["unread"] >= 1 and [n["title"] for n in after["items"]] == ["1 source is waiting for your review"]


def test_a_campaign_you_are_not_in_is_not_found(world):
    assert world.get(f"/api/v1/campaigns/{uuid4()}/notifications").status_code == 404
