"""Tests for prune_api_deployments.plan. Run: python -m pytest .github/scripts -q"""

import pathlib
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from prune_api_deployments import plan  # noqa: E402

NOW = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)


def deployment(uid, hours_ago, sha):
    return {"uid": uid, "created": (NOW - timedelta(hours=hours_ago)).timestamp() * 1000, "meta": {"githubCommitSha": sha + "0" * 28}}


def image(iid, hours_ago, tag):
    return {"id": iid, "createdAt": (NOW - timedelta(hours=hours_ago)).isoformat().replace("+00:00", "Z"), "tags": [tag] if tag else [],
            "sizeInBytes": 580_000_000}


DEPLOYS = [deployment("d1", 1, "aaaaaaaaaaaa"), deployment("d2", 5, "bbbbbbbbbbbb"), deployment("d3", 30, "cccccccccccc"),
           deployment("d4", 60, "dddddddddddd")]


def test_keeps_the_newest_and_deletes_the_rest_with_their_images():
    images = [image("i1", 1.5, "aaaaaaaaaaaa"), image("i2", 5, "bbbbbbbbbbbb"), image("i3", 30, "cccccccccccc"), image("i4", 60, "dddddddddddd")]
    old, old_images = plan(DEPLOYS, "d1", images, 2, NOW)
    assert [d["uid"] for d in old] == ["d3", "d4"] and [i["id"] for i in old_images] == ["i3", "i4"]


def test_the_live_deployment_is_kept_even_when_older_than_the_newest():
    images = [image("i3", 30, "cccccccccccc"), image("i4", 60, "dddddddddddd")]
    old, old_images = plan(DEPLOYS, "d3", images, 2, NOW)  # rolled back to d3
    assert [d["uid"] for d in old] == ["d4"] and [i["id"] for i in old_images] == ["i4"]


def test_a_young_image_is_kept_while_its_build_may_still_be_running():
    images = [image("new", 0.5, "eeeeeeeeeeee"), image("untagged-old", 10, None)]
    _, old_images = plan(DEPLOYS, "d1", images, 2, NOW)
    assert [i["id"] for i in old_images] == ["untagged-old"]
