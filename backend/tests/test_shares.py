"""Read-only share links: create, list, open without signing in, expire, revoke. Runs on a real Neon database with the
summary model faked; skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set. The test workspace is deleted afterwards."""

from uuid import uuid4

import psycopg
import pytest

from app.api.shares import hash_token
from app.core.auth import AuthUser, current_user
from app.main import app

from tests.test_executive import model, needs_db  # noqa: F401
from tests.test_report_api import settings, world  # noqa: F401


def links(world):
    return f"/api/v1/campaigns/{world.world.campaign}/share-links"


def create(world, **body):
    return world.post(links(world), json=body)


def token_of(created):
    return created.json()["url"].rsplit("/shared/", 1)[1]


@needs_db
def test_a_link_is_created_once_and_listed_without_its_token(world, model):
    made = create(world)
    assert made.status_code == 201
    body = made.json()
    assert "/shared/" in body["url"] and body["active"] and body["revoked_at"] is None
    listed = world.get(links(world)).json()
    assert [row["id"] for row in listed] == [body["id"]]
    assert "url" not in listed[0] and token_of(made) not in str(listed)
    with psycopg.connect(settings.database_url_admin) as admin:
        stored = admin.execute("select token_hash from share_links where id = %s", (body["id"],)).fetchone()[0]
    assert stored == hash_token(token_of(made)) and stored != token_of(made)  # only the hash is kept


@needs_db
def test_anyone_with_the_link_reads_the_frozen_report(world, model):
    w = world.world
    token = token_of(create(world))
    with psycopg.connect(settings.database_url_admin) as admin:  # the live data moves on after the link was made
        admin.execute("insert into insights (campaign_id, theme_id, summary_text, severity) values (%s, %s, 'later', 3)", (w.campaign, w.t_export))
    app.dependency_overrides.pop(current_user)  # a visitor is not signed in
    opened = world.get(f"/api/v1/shared/{token}")
    assert opened.status_code == 200
    body = opened.json()
    assert body["report"]["campaign"] == "C" and body["report"]["numbers"]["insights"] == 4  # not 5
    assert body["report"]["summary"].startswith("Customers mostly raised Slow export")
    assert opened.headers["cache-control"] == "no-store" and "noindex" in opened.headers["x-robots-tag"]
    assert body["expires_at"] > body["shared_at"]


@needs_db
def test_opening_a_link_tells_the_campaign_once_a_day(world, model):
    w = world.world
    token = token_of(create(world))
    app.dependency_overrides.pop(current_user)
    for _ in range(3):
        assert world.get(f"/api/v1/shared/{token}").status_code == 200
    with psycopg.connect(settings.database_url_admin) as admin:
        rows = admin.execute("select title, link from notifications where campaign_id = %s and kind = 'info'", (w.campaign,)).fetchall()
        opened_at = admin.execute("select last_opened_at from share_links where token_hash = %s", (hash_token(token),)).fetchone()[0]
    assert rows == [("Your shared report was opened", "/roadmap/executive-report")] and opened_at is not None


@needs_db
def test_unknown_expired_and_revoked_links_are_all_not_found(world, model):
    first, second = create(world), create(world)
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("update share_links set expires_at = now() - interval '1 minute' where id = %s", (first.json()["id"],))
    revoked = world.delete(f"{links(world)}/{second.json()['id']}")
    assert revoked.status_code == 204
    app.dependency_overrides.pop(current_user)
    assert world.get(f"/api/v1/shared/{token_of(first)}").status_code == 404  # expired
    assert world.get(f"/api/v1/shared/{token_of(second)}").status_code == 404  # revoked
    assert world.get("/api/v1/shared/not-a-real-token").status_code == 404
    with psycopg.connect(settings.database_url_admin) as admin:
        assert admin.execute("select count(*) from notifications where kind = 'info'").fetchone()[0] == 0  # nothing opened, nothing announced


@needs_db
def test_the_list_marks_revoked_and_expired_links_as_not_active(world, model):
    gone = create(world).json()
    create(world)
    world.delete(f"{links(world)}/{gone['id']}")
    states = {row["id"]: row["active"] for row in world.get(links(world)).json()}
    assert states[gone["id"]] is False and list(states.values()).count(True) == 1


@needs_db
def test_the_lifetime_is_limited(world, model):
    assert create(world, days=0).status_code == 422
    assert create(world, days=91).status_code == 422
    assert create(world, days=7).status_code == 201


@needs_db
def test_there_is_a_cap_on_active_links(world, model, monkeypatch):
    from app.api import shares
    monkeypatch.setattr(shares, "MAX_ACTIVE", 2)
    assert [create(world).status_code for _ in range(3)] == [201, 201, 409]


@needs_db
def test_someone_elses_campaign_cannot_be_shared_listed_or_revoked(world, model):
    mine = create(world).json()["id"]
    app.dependency_overrides[current_user] = lambda: AuthUser(id=uuid4())
    assert create(world).status_code == 404
    assert world.get(links(world)).status_code == 404
    assert world.delete(f"{links(world)}/{mine}").status_code == 404
