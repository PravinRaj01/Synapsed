"""The weekly email on a real Neon database, with the mail sender faked.
Skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set. The test workspace and user are deleted afterwards."""

import re

import psycopg
import pytest

from app.api import digest
from app.core.config import Settings, get_settings
from app.core.database import get_pool
from app.mailer import MailNotConfigured, render_digest, unsubscribe_token, valid_unsubscribe
from app.main import app

from tests.test_report_api import settings as real_settings, world  # noqa: F401  (a campaign with sources, themes and insights)

pytestmark = pytest.mark.skipif(
    not (real_settings.database_url and real_settings.database_url_admin),
    reason="DATABASE_URL and DATABASE_URL_ADMIN are not set",
)

SETTINGS = Settings(cron_secret="s3cret-for-tests", smtp_username="sender@example.com", smtp_password="x", public_api_url="https://api.test", public_web_url="https://web.test")


@pytest.fixture
def mailbox(world, monkeypatch):  # noqa: F811
    """The test user exists as a verified sign-in user; every email 'sent' lands in a list."""
    w = world.world
    with psycopg.connect(real_settings.database_url_admin) as admin:
        admin.execute(
            """insert into neon_auth."user" (id, name, email, "emailVerified") values (%s, 'Dana Test', %s, true)""",
            (w.who.id, f"dana-{w.who.id}@example.com"))
    sent = []
    monkeypatch.setattr(digest, "send_mail", lambda settings, to, subject, html, text: sent.append((to, subject, html, text)))
    # send_digests runs for everyone who opted in, and the database is shared: real people get nothing and keep their data
    real_build = digest.build_digest
    monkeypatch.setattr(digest, "build_digest", lambda user_id: real_build(user_id) if user_id == w.who.id else [])
    app.dependency_overrides[get_settings] = lambda: SETTINGS
    yield sent
    app.dependency_overrides.pop(get_settings, None)
    with psycopg.connect(real_settings.database_url_admin) as admin:
        admin.execute("delete from notification_prefs where user_id = %s", (w.who.id,))
        admin.execute("""delete from neon_auth."user" where id = %s""", (w.who.id,))


def turn_on(world, on=True):
    return world.put("/api/v1/notification-prefs", json={"weekly_email": on})


def other_recipients(world):
    """People other than the test user who opted in on this database (their digests are not built, see the fixture)."""
    with get_pool().connection() as conn:
        return sum(1 for p in conn.execute("select user_id from digest_recipients()").fetchall() if p["user_id"] != world.world.who.id)


def test_the_setting_is_off_until_turned_on(world):
    assert world.get("/api/v1/notification-prefs").json() == {"weekly_email": False}
    assert turn_on(world).json() == {"weekly_email": True}
    assert world.get("/api/v1/notification-prefs").json() == {"weekly_email": True}
    assert turn_on(world, False).json() == {"weekly_email": False}


def test_only_people_who_opted_in_get_one_and_never_twice_in_a_week(world, mailbox):
    assert digest.send_digests(SETTINGS)["sent"] == 0 and mailbox == []  # nobody opted in
    turn_on(world)
    result = digest.send_digests(SETTINGS)
    assert (result["sent"], result["failed"]) == (1, 0)
    to, subject, html, text = mailbox[0]
    assert to.startswith("dana-") and subject == "Your Synapsed week" and "Hi Dana," in text
    assert "https://api.test/api/v1/email/unsubscribe?user=" in html and "https://web.test/dashboard" in html
    assert digest.send_digests(SETTINGS)["sent"] == 0  # already sent this week


def test_no_email_when_there_is_nothing_to_say(world, mailbox):
    w = world.world
    turn_on(world)
    with psycopg.connect(real_settings.database_url_admin) as admin:
        admin.execute("delete from insights where campaign_id = %s", (w.campaign,))
        admin.execute("delete from resources where campaign_id = %s and status = 'staged'", (w.campaign,))
    result = digest.send_digests(SETTINGS)
    assert (result["sent"], result["skipped"]) == (0, 1 + other_recipients(world)) and mailbox == []


def test_the_unsubscribe_link_turns_it_off_and_a_forged_one_does_not(world, mailbox):
    w = world.world
    turn_on(world)
    link = re.search(r'href="(https://api.test)(/api/v1/email/unsubscribe\?[^"]+)"', (digest.send_digests(SETTINGS), mailbox[0][2])[1]).group(2).replace("&amp;", "&")
    assert world.get(link.replace(str(w.who.id), str(w.who.id)[:-1] + "0")).status_code == 400
    assert world.get("/api/v1/email/unsubscribe?user=%s&token=nope" % w.who.id).status_code == 400
    assert world.get("/api/v1/notification-prefs").json() == {"weekly_email": True}
    assert world.get(link).status_code == 200
    assert world.get("/api/v1/notification-prefs").json() == {"weekly_email": False}


def test_the_scheduled_call_needs_the_secret(world, mailbox):
    assert world.post("/api/v1/cron/weekly-digest").status_code == 401
    assert world.post("/api/v1/cron/weekly-digest", headers={"Authorization": "Bearer wrong"}).status_code == 401
    ok = world.post("/api/v1/cron/weekly-digest", headers={"Authorization": f"Bearer {SETTINGS.cron_secret}"})
    assert ok.status_code == 200 and ok.json()["recipients"] == other_recipients(world) and mailbox == []


def test_without_a_cron_secret_the_call_is_always_refused(world):
    app.dependency_overrides[get_settings] = lambda: Settings(cron_secret="")
    try:
        assert world.post("/api/v1/cron/weekly-digest", headers={"Authorization": "Bearer "}).status_code == 401
    finally:
        app.dependency_overrides.pop(get_settings, None)


def test_unsubscribe_tokens_belong_to_one_person():
    token = unsubscribe_token(SETTINGS, "u1")
    assert valid_unsubscribe(SETTINGS, "u1", token) and not valid_unsubscribe(SETTINGS, "u2", token)
    assert not valid_unsubscribe(Settings(cron_secret=""), "u1", token)


def test_the_email_lists_changes_themes_and_waiting_sources_and_escapes_names():
    html, text = render_digest("Dana Test", [{"name": "Q3 <Launch>", "new_insights": 5, "waiting": 2, "changes": ["Slow export is up"], "themes": [{"label": "Slow export", "impact": 100.0}]}],
                               "https://web.test", "https://api.test/u")
    assert "Q3 &lt;Launch&gt;" in html and "<Launch>" not in html
    assert "5 new pain points this week · 2 sources waiting for your review" in text and "Slow export is up" in text and "1. Slow export (100/100)" in text
    assert "https://api.test/u" in text


def test_sending_without_a_mailbox_login_is_reported():
    from app.mailer import send_mail
    with pytest.raises(MailNotConfigured):
        send_mail(Settings(smtp_username="", smtp_password=""), "a@b.c", "s", "<p>h</p>", "h")
