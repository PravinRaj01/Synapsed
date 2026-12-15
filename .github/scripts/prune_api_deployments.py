"""Delete old production deployments of the API and their container images, keeping the newest few and the live one.

Each API deployment stores a container image of about 580 MB, counted against the Hobby plan's 10 GB of Functions
Storage and 10 GB of Images Storage; over 10 GB, Vercel can block deploys. Run by .github/workflows/prune-api-deployments.yml.

Environment:
    VERCEL_TOKEN      token for the team that owns the project (in CI); locally, VERCEL_CLI_ARGS can pass -Q <dir> instead
    VERCEL_BIN        default vercel; on Windows use "node <path>/vercel/dist/vc.js", since cmd.exe would split the
                      query strings at "&"
    VERCEL_TEAM_ID    the team (scope)
    VERCEL_PROJECT    default synapsed-api
    API_DOMAIN        default synapsed-api.vercel.app: the deployment it points at is never deleted
    KEEP              default 2: how many of the newest ready production deployments to keep

    python .github/scripts/prune_api_deployments.py --dry-run
"""

import argparse
import json
import os
import shlex
import subprocess
from datetime import datetime, timedelta, timezone

PROJECT = os.environ.get("VERCEL_PROJECT", "synapsed-api")
DOMAIN = os.environ.get("API_DOMAIN", "synapsed-api.vercel.app")
REPOSITORY = "dockerfile"  # the registry repository Vercel builds Dockerfile images into
MIN_IMAGE_AGE = timedelta(hours=2)  # a build in progress may have pushed its image before its deployment is ready


def vercel(*args: str) -> str:
    cmd = [*shlex.split(os.environ.get("VERCEL_BIN", "vercel")), *args, *shlex.split(os.environ.get("VERCEL_CLI_ARGS", ""))]
    if os.environ.get("VERCEL_TEAM_ID"):
        cmd += ["--scope", os.environ["VERCEL_TEAM_ID"]]
    if os.environ.get("VERCEL_TOKEN"):
        cmd += ["--token", os.environ["VERCEL_TOKEN"]]
    done = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
    if done.returncode:
        raise SystemExit(f"vercel {args[0]} failed: {done.stderr.strip()[-500:]}")
    return done.stdout


def as_json(text: str):
    return json.loads(text[text.index("{"):])


def plan(deployments: list[dict], live: str, images: list[dict], keep: int, now: datetime) -> tuple[list[dict], list[dict]]:
    """The deployments and images to delete. Never the newest `keep` ready ones, the live one, or their images."""
    newest = sorted(deployments, key=lambda d: d["created"], reverse=True)
    kept = newest[:keep] + [d for d in newest[keep:] if d["uid"] == live]
    kept_ids = {d["uid"] for d in kept}
    kept_tags = {(d.get("meta") or {}).get("githubCommitSha", "")[:12] for d in kept} - {""}
    old_deployments = [d for d in newest if d["uid"] not in kept_ids]

    def old(image: dict) -> bool:
        created = datetime.fromisoformat(image["createdAt"].replace("Z", "+00:00"))
        return now - created > MIN_IMAGE_AGE and not kept_tags.intersection(image.get("tags") or [])

    return old_deployments, [i for i in images if old(i)]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dry-run", action="store_true", help="list what would be deleted, delete nothing")
    args = parser.parse_args()
    keep = int(os.environ.get("KEEP", "2"))
    if keep < 1:
        raise SystemExit("KEEP must be at least 1")

    live = as_json(vercel("api", f"/v4/aliases/{DOMAIN}")).get("deploymentId")
    deployments = as_json(vercel("api", f"/v6/deployments?projectId={PROJECT}&target=production&state=READY&limit=100"))["deployments"]
    if not live or live not in {d["uid"] for d in deployments}:
        raise SystemExit(f"{DOMAIN} does not point at a ready production deployment of {PROJECT} ({live}); deleting nothing")
    images = as_json(vercel("vcr", "image", "ls", REPOSITORY, "--project", PROJECT, "--json", "--limit", "100"))["images"]

    old_deployments, old_images = plan(deployments, live, images, keep, datetime.now(timezone.utc))
    print(f"{len(deployments)} ready production deployments, {len(images)} images; live: {live}")
    for d in old_deployments:
        print(f"  deployment {d['uid']}  {(d.get('meta') or {}).get('githubCommitSha', '')[:12]}")
    for i in old_images:
        print(f"  image {i['id']}  {i.get('tags')}  {i['sizeInBytes'] / 1e6:.0f} MB")
    if not (old_deployments or old_images):
        print("nothing to delete")
        return 0
    if args.dry_run:
        print("dry run: nothing deleted")
        return 0
    if old_deployments:
        vercel("remove", *[d["uid"] for d in old_deployments], "--yes")
    for image in old_images:
        vercel("vcr", "image", "delete", REPOSITORY, image["id"], "--project", PROJECT, "--yes")
    freed = sum(i["sizeInBytes"] for i in old_images) / 1e9
    print(f"deleted {len(old_deployments)} deployments and {len(old_images)} images ({freed:.2f} GB of images)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
