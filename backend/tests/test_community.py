"""Hacker News and GitHub issues as sources: the readers (with the network faked), then the endpoint on a real Neon
database. The endpoint tests are skipped unless DATABASE_URL and DATABASE_URL_ADMIN are set."""

from uuid import uuid4

import httpx
import pytest

from app.ingestion import community

from tests.test_ingestion_api import campaign, client, fetch, pytestmark, who  # noqa: F401  (a campaign, a client and a user)


class Net:
    """A fake network: answers each URL from a table and remembers what was asked."""

    def __init__(self, answers):
        self.answers = answers
        self.calls: list[tuple[str, dict]] = []

    def __call__(self, url, **kwargs):
        self.calls.append((url, kwargs))
        for prefix, response in self.answers.items():
            if url.startswith(prefix):
                return response(url) if callable(response) else response
        raise AssertionError(f"unexpected request {url}")


def ok(body):
    return httpx.Response(200, json=body)


def test_plain_text_drops_tags_and_entities_but_keeps_comparison_signs():
    assert community._plain("<p>Load <b>over</b> 5 &gt; 3</p><p>x < y and z > w</p>") == "Load over 5 > 3\n\nx < y and z > w"
    assert community._plain(None) == ""


# ---------------------------------------------------------------- Hacker News (pure)

def story(n, comments=5):
    return {"objectID": str(n), "title": f"Story {n}", "num_comments": comments}


def thread(title, text, replies):
    return {"title": title, "text": text, "children": [{"text": r, "author": "someone_real", "children": []} for r in replies]}


@pytest.fixture
def hn(monkeypatch):
    items = {
        "1": thread("Why month-end close is painful", "<p>We close <i>every</i> month.</p>", ["Reconciliation &amp; matching takes days.", "<p>Same here.</p><p>Exports fail.</p>", "We gave up on the tool.", "Support never answers."]),
        "3": thread("Another one", None, ["a reply here", "another reply", "third reply"]),
    }
    net = Net({
        community.HN_SEARCH: ok({"hits": [story(1), story(2, comments=1), story(3), story(4)]}),
        "https://hn.algolia.com/api/v1/items/": lambda url: ok(items[url.rsplit("/", 1)[1]]) if url.rsplit("/", 1)[1] in items else httpx.Response(404),
    })
    monkeypatch.setattr(community.httpx, "get", net)
    return net


def test_hacker_news_threads_become_a_post_and_its_replies_without_usernames(hn):
    docs = community.hackernews("month-end close", 5)
    assert [d.title for d in docs] == ["Hacker News: Why month-end close is painful", "Hacker News: Another one"]  # a thread with 1 reply and one that is gone are skipped
    first = docs[0]
    assert first.url == "https://news.ycombinator.com/item?id=1"
    assert first.text.startswith("Why month-end close is painful\n\nWe close every month.\n\nReplies:\n- Reconciliation & matching takes days.")
    assert "<" not in first.text and "&amp;" not in first.text and "someone_real" not in first.text


def test_hacker_news_stops_at_the_limit_and_asks_for_stories_only(hn):
    assert len(community.hackernews("close", 1)) == 1
    url, kwargs = hn.calls[0]
    assert url == community.HN_SEARCH and kwargs["params"]["tags"] == "story" and kwargs["params"]["query"] == "close"


def test_hacker_news_replies_are_capped(monkeypatch):
    many = thread("Big", None, [f"reply {i}" for i in range(100)])
    monkeypatch.setattr(community.httpx, "get", Net({community.HN_SEARCH: ok({"hits": [story(1, 100)]}), "https://hn.algolia.com/api/v1/items/": ok(many)}))
    [doc] = community.hackernews("big", 3)
    assert doc.text.count("\n- ") == community.MAX_REPLIES


def test_hacker_news_being_down_is_a_message(monkeypatch):
    monkeypatch.setattr(community.httpx, "get", Net({community.HN_SEARCH: httpx.Response(503)}))
    with pytest.raises(community.CommunityError, match="Hacker News search is unavailable"):
        community.hackernews("x y z", 3)

    def down(*args, **kwargs):
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(community.httpx, "get", down)
    with pytest.raises(community.CommunityError, match="could not be reached"):
        community.hackernews("x y z", 3)


# ---------------------------------------------------------------- GitHub (pure)

def issue(n, comments=2, pr=False, body="It breaks when the ledger is large."):
    out = {"number": n, "title": f"Issue {n}", "body": body, "comments": comments, "html_url": f"https://github.com/acme/app/issues/{n}", "comments_url": f"https://api.github.com/repos/acme/app/issues/{n}/comments"}
    return {**out, "pull_request": {}} if pr else out


@pytest.fixture
def gh(monkeypatch):
    net = Net({
        f"{community.GITHUB}/repos/acme/app/issues": lambda url: ok([issue(1), issue(2, pr=True), issue(3, comments=0), issue(4, body=None)]) if url.endswith("/issues") else ok([{"body": "Same **problem** here <3", "user": {"login": "a_real_login"}}, {"body": "  "}, {"body": "Fixed in v2?"}]),
        f"{community.GITHUB}/repos/acme/missing/issues": httpx.Response(404),
        f"{community.GITHUB}/repos/acme/busy/issues": httpx.Response(403),
        f"{community.GITHUB}/repos/acme/down/issues": httpx.Response(500),
    })
    monkeypatch.setattr(community.httpx, "get", net)
    return net


def test_github_issues_become_the_issue_and_its_replies_without_pull_requests_or_logins(gh):
    docs = community.github_issues("acme/app", 5)
    assert [d.title for d in docs] == ["GitHub issue: Issue 1", "GitHub issue: Issue 4"]  # the pull request and the issue with no replies are skipped
    assert docs[0].url == "https://github.com/acme/app/issues/1"
    assert docs[0].text == "Issue 1\n\nIt breaks when the ledger is large.\n\nReplies:\n- Same **problem** here <3\n- Fixed in v2?"  # blank replies dropped
    assert "a_real_login" not in docs[0].text


def test_github_accepts_the_repository_as_a_link_and_sends_a_token_when_there_is_one(gh):
    community.github_issues("https://github.com/acme/app/", 1, token="ghp_test")
    url, kwargs = gh.calls[0]
    assert url == f"{community.GITHUB}/repos/acme/app/issues"
    assert kwargs["headers"]["Authorization"] == "Bearer ghp_test" and kwargs["params"]["sort"] == "comments"
    sent = len(gh.calls)
    community.github_issues("acme/app", 1)
    assert all("Authorization" not in kw["headers"] for _, kw in gh.calls[sent:])  # no token, no header


@pytest.mark.parametrize("bad", ["", "acme", "acme/app/extra", "../etc/passwd", "ac me/app", "acme/app?x=1", "a" * 101 + "/b"])
def test_github_refuses_anything_that_is_not_owner_slash_name(gh, bad):
    with pytest.raises(community.CommunityError, match="owner/name"):
        community.github_issues(bad, 3)
    assert gh.calls == []  # nothing was sent anywhere


def test_github_failures_say_what_to_do(gh):
    with pytest.raises(community.CommunityError, match="no public repository called acme/missing"):
        community.github_issues("acme/missing", 3)
    with pytest.raises(community.CommunityError, match="limiting requests"):
        community.github_issues("acme/busy", 3)
    with pytest.raises(community.CommunityError, match="unavailable"):
        community.github_issues("acme/down", 3)


# ---------------------------------------------------------------- the endpoint

DOCS = [
    community.Doc("Hacker News: Close is painful", "https://news.ycombinator.com/item?id=1", "Month-end close is painful for finance teams. Email jo@example.com for details. " * 6),
    community.Doc("Hacker News: Empty", "https://news.ycombinator.com/item?id=2", "   "),
]


def test_a_hacker_news_search_stages_threads_for_review_with_personal_details_hidden(client, campaign, who, monkeypatch):
    monkeypatch.setattr(community, "hackernews", lambda q, n: DOCS)
    r = client.post("/api/v1/research/community", json={"campaign_id": str(campaign.id), "kind": "hackernews", "query": "month-end close"})
    assert r.status_code == 200, r.text
    ok_, empty = r.json()
    assert ok_["resource"]["status"] == "staged" and empty["skipped"] == "no text"
    [row] = fetch(who, "select title, source_type, source_url, content, status from resources")
    assert (row["title"], row["source_type"], row["source_url"], row["status"]) == ("Hacker News: Close is painful", "web_scrape", "https://news.ycombinator.com/item?id=1", "staged")
    assert "jo@example.com" not in row["content"]


def test_a_github_request_passes_the_repository_the_limit_and_the_configured_token(client, campaign, monkeypatch):
    seen = {}
    monkeypatch.setattr(community, "github_issues", lambda repo, n, token="": seen.update(repo=repo, n=n, token=token) or [])
    monkeypatch.setattr(api_settings(), "github_token", "ghp_configured")
    r = client.post("/api/v1/research/community", json={"campaign_id": str(campaign.id), "kind": "github", "query": "acme/app", "max_results": 3})
    assert r.status_code == 200 and r.json() == []
    assert seen == {"repo": "acme/app", "n": 3, "token": "ghp_configured"}


def api_settings():
    from app.api import ingestion

    return ingestion.get_settings()


def test_a_service_that_is_down_is_a_502_with_its_message(client, campaign, monkeypatch):
    def refuse(*args, **kwargs):
        raise community.CommunityError("GitHub has no public repository called acme/nope")

    monkeypatch.setattr(community, "github_issues", refuse)
    r = client.post("/api/v1/research/community", json={"campaign_id": str(campaign.id), "kind": "github", "query": "acme/nope"})
    assert r.status_code == 502 and "no public repository" in r.json()["detail"]


def test_only_the_two_kinds_and_a_real_query_are_accepted(client, campaign):
    body = {"campaign_id": str(campaign.id), "kind": "hackernews", "query": "close"}
    assert client.post("/api/v1/research/community", json={**body, "kind": "reddit"}).status_code == 422
    assert client.post("/api/v1/research/community", json={**body, "query": "ab"}).status_code == 422
    assert client.post("/api/v1/research/community", json={**body, "max_results": 11}).status_code == 422


def test_someone_elses_campaign_is_not_found(client, campaign, who):
    who.id = uuid4()
    r = client.post("/api/v1/research/community", json={"campaign_id": str(campaign.id), "kind": "hackernews", "query": "anything at all"})
    assert r.status_code == 404
