"""Public community sources, read without a key: Hacker News threads and GitHub issues.

Each becomes one plain text document (the post, then the replies) for the staging vault. Usernames are left out, and the
usual personal-detail scrub runs on the text afterwards. Requests are small and on demand; nothing is crawled.
"""

import html
import re
from dataclasses import dataclass

import httpx

HN_SEARCH = "https://hn.algolia.com/api/v1/search"
HN_ITEM = "https://hn.algolia.com/api/v1/items/{id}"
GITHUB = "https://api.github.com"
TIMEOUT = 15.0
MIN_COMMENTS = 3  # a thread with fewer replies has little to learn from
MAX_REPLIES = 40
MAX_REPLY_CHARS = 1500
REPO = re.compile(r"^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$")
TAGS = re.compile(r"</?[A-Za-z][^<>]*>")  # a tag starts with a letter, so "x < y and z > w" is left alone


class CommunityError(Exception):
    """A problem to show the user: an unknown repository, a service that is busy or down."""


@dataclass
class Doc:
    title: str
    url: str
    text: str


def _plain(text: str | None) -> str:
    """HTML (Hacker News) or Markdown (GitHub) as plain text: tags dropped, entities decoded, blank runs collapsed."""
    text = html.unescape(TAGS.sub(" ", (text or "").replace("<p>", "\n\n")))
    return re.sub(r"\n{3,}", "\n\n", re.sub(r" ?\n ?", "\n", re.sub(r"[ \t]+", " ", text))).strip()


def _get(url: str, **kwargs) -> httpx.Response:
    try:
        return httpx.get(url, timeout=TIMEOUT, follow_redirects=False, **kwargs)
    except httpx.HTTPError as exc:
        raise CommunityError("That site could not be reached. Try again shortly.") from exc


def _flatten(node: dict, out: list[str]) -> None:
    """Every reply under a Hacker News item, top to bottom, without who wrote it."""
    for child in node.get("children") or []:
        if len(out) >= MAX_REPLIES:
            return
        text = _plain(child.get("text"))
        if text:
            out.append(text[:MAX_REPLY_CHARS])
        _flatten(child, out)


def hackernews(query: str, limit: int) -> list[Doc]:
    """Stories matching the words, each with the replies under it. Stories with almost no discussion are skipped."""
    response = _get(HN_SEARCH, params={"query": query, "tags": "story", "hitsPerPage": min(limit * 3, 30)})
    if response.status_code >= 400:
        raise CommunityError("Hacker News search is unavailable. Try again shortly.")
    docs: list[Doc] = []
    for hit in response.json().get("hits", []):
        if len(docs) >= limit:
            break
        if (hit.get("num_comments") or 0) < MIN_COMMENTS or not hit.get("objectID"):
            continue
        item = _get(HN_ITEM.format(id=hit["objectID"]))
        if item.status_code >= 400:
            continue
        thread = item.json()
        replies: list[str] = []
        _flatten(thread, replies)
        if len(replies) < MIN_COMMENTS:
            continue
        title = _plain(thread.get("title") or hit.get("title")) or "Hacker News thread"
        body = _plain(thread.get("text"))
        text = "\n\n".join([title, *([body] if body else []), "Replies:\n" + "\n".join(f"- {r}" for r in replies)])
        docs.append(Doc(f"Hacker News: {title}"[:200], f"https://news.ycombinator.com/item?id={hit['objectID']}", text))
    return docs


def github_issues(repo: str, limit: int, token: str = "") -> list[Doc]:
    """The most discussed issues of a public repository (pull requests left out), each with its first replies."""
    repo = repo.strip().removeprefix("https://github.com/").strip("/")
    if not REPO.match(repo):
        raise CommunityError("Write the repository as owner/name, for example vercel/next.js")
    headers = {"Accept": "application/vnd.github+json", **({"Authorization": f"Bearer {token}"} if token else {})}
    listed = _get(f"{GITHUB}/repos/{repo}/issues", headers=headers, params={"state": "all", "sort": "comments", "direction": "desc", "per_page": min(limit * 2, 30)})
    if listed.status_code == 404:
        raise CommunityError(f"GitHub has no public repository called {repo}")
    if listed.status_code in (403, 429):
        raise CommunityError("GitHub is limiting requests right now. Try again in a while.")
    if listed.status_code >= 400:
        raise CommunityError("GitHub is unavailable. Try again shortly.")
    docs: list[Doc] = []
    for issue in listed.json():
        if len(docs) >= limit:
            break
        if "pull_request" in issue or not issue.get("comments"):
            continue
        replies = _get(issue["comments_url"], headers=headers, params={"per_page": 20})
        if replies.status_code >= 400:
            continue
        said = [_plain(c.get("body"))[:MAX_REPLY_CHARS] for c in replies.json() if _plain(c.get("body"))]
        body = _plain(issue.get("body"))
        text = "\n\n".join([issue["title"], *([body[:6000]] if body else []), *(["Replies:\n" + "\n".join(f"- {s}" for s in said)] if said else [])])
        docs.append(Doc(f"GitHub issue: {issue['title']}"[:200], issue["html_url"], text))
    return docs
