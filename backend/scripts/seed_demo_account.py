"""Create a demo account that looks like a team is already working in it.

The account (a product manager at an invented task app, "Orbit") gets a workspace with two campaigns:
  * "Q1 customer feedback": the sample pack in frontend/public/samples, uploaded through the real ingestion code,
    approved (all but the Malay interview, left waiting so the review step can be tried) and analysed by the real
    pipeline, so the dashboard, themes, roadmap, chat and PRDs have content.
  * "Try the sample files": empty, so the Getting started checklist starts at zero and the pack can be uploaded by hand.

It runs the API in this process against the database in backend/.env (no server needed), signs in as the demo user to
get a normal token, and spends a modest amount of model quota on the analysis. No email is sent: the user is inserted
with a verified address, the way tests make throwaway users.

Run from backend/ (so the settings read .env) with PYTHONPATH=. :
    PYTHONPATH=. python scripts/seed_demo_account.py                 # create it, print the login once
    PYTHONPATH=. python scripts/seed_demo_account.py --reset         # delete the Orbit workspace and rebuild it
    PYTHONPATH=. python scripts/seed_demo_account.py --password ...  # choose the password (else one is generated)
    PYTHONPATH=. python scripts/seed_demo_account.py --skip-analysis # everything except the model calls (for trying the script)
The password is printed to the terminal only. It is never written to a file.
"""

import argparse
import hashlib
import json
import mimetypes
import os
import secrets
import sys
import time
import unicodedata
from pathlib import Path

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
ORIGIN = "https://synapsed-web.vercel.app"  # an origin the auth service trusts, whatever its localhost setting
TOKEN_SECONDS = 10 * 60  # tokens last 15 minutes: renew well before

DEFAULT_EMAIL = "demo@example.com"
DEMO_NAME = "Maya Chen"
WORKSPACE = {
    "name": "Orbit",
    "company": "Orbit",
    "industry": "Productivity software",
    "domain": "A task and notes app for small teams",
    "target_audience": "Team leads and owners of teams of 5 to 30 people",
    "owner_role": "Product manager",
}
SEGMENTS = [
    {"name": "Enterprise", "tier": "enterprise", "weight": 3, "description": "Business plan: agencies and larger teams"},
    {"name": "Mid-Market", "tier": "mid_market", "weight": 2, "description": "Team plan: small teams that rely on Orbit daily"},
    {"name": "Free", "tier": "free", "weight": 1, "description": "Free plan: individuals and very small teams"},
]
WORKED_ON = {"name": "Q1 customer feedback", "goal": "Why do small teams lose trust in Orbit after the first months, and what should we fix first?"}
EMPTY = {"name": "Try the sample files", "goal": "An empty campaign: upload the sample pack yourself and watch each step."}

# What goes into the worked-on campaign. `segment` tags a whole file; `columns` splits a spreadsheet by its own column.
FILES = [
    {"file": "orbit-interview-team-lead.txt", "source_type": "transcript", "segment": "Mid-Market"},
    {"file": "orbit-agency-owner-notes.md", "source_type": "transcript", "segment": "Enterprise"},
    {"file": "orbit-temu-bual-bahasa-melayu.txt", "source_type": "transcript", "segment": "Free", "leave_staged": True},
    {"file": "orbit-support-tickets.csv", "source_type": "ticket", "text_column": "message", "segment_column": "segment"},
    {"file": "orbit-survey-answers.csv", "source_type": "survey", "text_column": "what_should_we_fix_first", "segment_column": "segment"},
]


def hash_password(password: str) -> str:
    """Better Auth's password hash: scrypt (N=16384, r=16, p=1, 64 bytes), NFKC-normalised, as "salt:key" in hex."""
    salt = os.urandom(16).hex()
    key = hashlib.scrypt(unicodedata.normalize("NFKC", password).encode(), salt=salt.encode(), n=16384, r=16, p=1, dklen=64, maxmem=128 * 1024 * 1024)
    return f"{salt}:{key.hex()}"


def parse_sse(lines) -> list[tuple[str, dict]]:
    """(event, data) pairs from the lines of a text/event-stream body. Comments and keep-alives are skipped."""
    events, name = [], None
    for line in lines:
        line = line.rstrip("\r\n")
        if line.startswith("event:"):
            name = line[6:].strip()
        elif line.startswith("data:") and name:
            events.append((name, json.loads(line[5:].strip())))
            name = None
    return events


def ensure_user(admin, email: str, password: str) -> str:
    row = admin.execute('select id from neon_auth."user" where email = %s', (email,)).fetchone()
    if row:
        uid = row[0]
        admin.execute('update neon_auth."user" set name = %s, "emailVerified" = true, "updatedAt" = now() where id = %s', (DEMO_NAME, uid))
    else:
        uid = admin.execute(
            'insert into neon_auth."user" (name, email, "emailVerified", "updatedAt") values (%s, %s, true, now()) returning id',
            (DEMO_NAME, email),
        ).fetchone()[0]
    hashed = hash_password(password)
    if admin.execute("""select 1 from neon_auth.account where "userId" = %s and "providerId" = 'credential'""", (uid,)).fetchone():
        admin.execute("""update neon_auth.account set password = %s, "updatedAt" = now() where "userId" = %s and "providerId" = 'credential'""", (hashed, uid))
    else:
        admin.execute(
            'insert into neon_auth.account ("accountId", "providerId", "userId", password, "updatedAt") values (%s, %s, %s, %s, now())',
            (str(uid), "credential", uid, hashed),
        )
    return str(uid)


class Session:
    """The demo user's signed-in view of the API, running in this process, with a token that renews itself."""

    def __init__(self, email: str, password: str):
        import httpx
        from fastapi.testclient import TestClient

        from app.core.config import get_settings
        from app.main import app

        self.base = get_settings().neon_auth_base_url
        self.auth = httpx.Client(headers={"Origin": ORIGIN}, timeout=60)
        reply = self.auth.post(f"{self.base}/sign-in/email", json={"email": email, "password": password})
        if reply.status_code != 200:
            raise SystemExit(f"Signing in as {email} failed ({reply.status_code}): {reply.text[:200]}")
        self._client = TestClient(app)
        self.api = self._client.__enter__()  # runs the app's start-up, which opens the database pool
        self._token, self._at = "", 0.0

    def close(self) -> None:
        self._client.__exit__(None, None, None)
        self.auth.close()

    @property
    def token(self) -> str:
        if time.time() - self._at > TOKEN_SECONDS:
            reply = self.auth.get(f"{self.base}/token")
            reply.raise_for_status()
            self._token, self._at = reply.json()["token"], time.time()
        return self._token

    @property
    def headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    def request(self, method: str, path: str, **kw):
        reply = self.api.request(method, path, headers=self.headers, **kw)
        if reply.status_code >= 400:
            raise SystemExit(f"{method} {path} -> {reply.status_code}: {reply.text[:300]}")
        return reply.json() if reply.content else None


def upload(session: Session, campaign_id: str, segments: dict[str, str], spec: dict) -> list[dict]:
    path = SAMPLES / spec["file"]
    data = {"campaign_id": campaign_id, "source_type": spec["source_type"]}
    for key in ("text_column", "segment_column"):
        if spec.get(key):
            data[key] = spec[key]
    if spec.get("segment"):
        data["segment_id"] = segments[spec["segment"]]
    mime = mimetypes.guess_type(path.name)[0] or "text/plain"
    result = session.request("POST", "/api/v1/ingest", data=data, files={"file": (path.name, path.read_bytes(), mime)})
    return result["resources"]


def analyse(session: Session, campaign_id: str, attempts: int = 8) -> dict:
    """Run analysis batches until nothing is waiting. A model that is busy or rate-limited gets another try later."""
    for attempt in range(1, attempts + 1):
        with session.api.stream("POST", "/api/v1/analyze", json={"campaign_id": campaign_id}, headers=session.headers) as reply:
            if reply.status_code in (409, 429):
                wait = int(reply.headers.get("retry-after", 30))
                print(f"  analysis busy ({reply.status_code}); waiting {wait}s", flush=True)
                time.sleep(wait)
                continue
            if reply.status_code >= 400:
                raise SystemExit(f"POST /api/v1/analyze -> {reply.status_code}")
            events = parse_sse(reply.iter_lines())
        summary = next((d for n, d in events if n == "summary"), None)
        if summary is None:
            print(f"  attempt {attempt}: the run did not finish; trying again in 30s", flush=True)
            time.sleep(30)
            continue
        print(f"  analysed {summary['analysed']} source(s): {summary['insights']} insights, {summary['new_themes']} new themes, "
              f"{summary['roadmap_created']} roadmap items, {summary['failed']} failed, {summary['remaining']} waiting", flush=True)
        if summary["remaining"] == 0 and not summary["failed"]:
            return summary
        time.sleep(15)
    raise SystemExit("The analysis did not finish. Run the script again (it is safe to repeat) once the models are free.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--email", default=DEFAULT_EMAIL)
    parser.add_argument("--password", help="default: a new random one, printed once")
    parser.add_argument("--skip-analysis", action="store_true", help="upload and approve but do not analyse (spends no model quota)")
    parser.add_argument("--reset", action="store_true", help="delete the demo user's Orbit workspace first and rebuild it")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # file titles contain a dash that a Windows console garbles
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

    import psycopg

    from app.core.config import get_settings

    for spec in FILES:
        if not (SAMPLES / spec["file"]).exists():
            raise SystemExit(f"Missing sample file {SAMPLES / spec['file']}")
    password = args.password or secrets.token_urlsafe(14)
    with psycopg.connect(get_settings().database_url_admin, autocommit=True) as admin:
        user_id = ensure_user(admin, args.email, password)
        existing = admin.execute(
            "select w.id from workspaces w join workspace_members m on m.workspace_id = w.id where m.user_id = %s and w.name = %s",
            (user_id, WORKSPACE["name"]),
        ).fetchall()
        if existing and not args.reset:
            print(f"{args.email} already has an Orbit workspace; nothing rebuilt (use --reset to rebuild). The password was reset:")
            print(f"  email:    {args.email}\n  password: {password}")
            return
        for (workspace_id,) in existing:
            admin.execute("delete from workspaces where id = %s", (workspace_id,))
            print("removed the old Orbit workspace")

    session = Session(args.email, password)
    try:
        build(session, skip_analysis=args.skip_analysis)
    finally:
        session.close()
    print(f"\nDemo login (shown once, not saved anywhere):\n  email:    {args.email}\n  password: {password}")


def build(session: Session, *, skip_analysis: bool) -> None:
    workspace = session.request("POST", "/api/v1/workspaces", json=WORKSPACE)
    print("workspace:", workspace["name"])
    campaigns = {}
    for spec in (WORKED_ON, EMPTY):
        campaigns[spec["name"]] = session.request("POST", "/api/v1/campaigns", json={"workspace_id": workspace["id"], **spec, "segments": SEGMENTS})
        print("campaign:", spec["name"])
    worked = campaigns[WORKED_ON["name"]]
    segments = {s["name"]: s["id"] for s in worked["segments"]}

    print("uploading the sample pack")
    staged_on_purpose = set()
    for spec in FILES:
        for resource in upload(session, worked["id"], segments, spec):
            print(f"  {resource['title']}: {resource['status']}{' (duplicate)' if resource['duplicate'] else ''}")
            if spec.get("leave_staged"):
                staged_on_purpose.add(resource["id"])

    print("approving (embedding) the sources")
    for item in session.request("GET", "/api/v1/resources", params={"campaign_id": worked["id"], "status": "staged"}):
        if item["id"] not in staged_on_purpose:
            session.request("POST", f"/api/v1/resources/{item['id']}/approve")

    if skip_analysis:
        print("skipping the analysis")
    else:
        print("analysing")
        analyse(session, worked["id"])

    overview = session.request("GET", f"/api/v1/campaigns/{worked['id']}/overview")
    print(f"\nDone. {overview['resources']['approved']} sources approved, {overview['resources']['staged']} waiting, "
          f"{overview['insights']} insights, {overview['themes']} themes, {overview['roadmap_items']} roadmap items.")


if __name__ == "__main__":
    main()
