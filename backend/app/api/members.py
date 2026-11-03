"""Who is in a workspace, and how people join it.

Every member can see the member list. Owners and PMs invite people (a link is emailed; the person joins by opening it signed in with that
address), change roles and remove members. Only an owner can change or remove an owner, and a workspace always keeps one. The database
functions in schema.sql section 29 do the work and the checks, because the app's own role cannot read other people's rows or the auth users.
"""

import logging
import re
import secrets
from contextlib import contextmanager
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, field_validator

from app.api.common import require_manager
from app.api.shares import hash_token
from app.core.auth import AuthUser, current_user
from app.core.config import get_settings
from app.core.database import get_pool, user_tx
from app.core.rate_limit import limited
from app.mailer import MailNotConfigured, render_invite, send_mail

logger = logging.getLogger("synapsed.members")

router = APIRouter(prefix="/api/v1", tags=["members"])

INVITE_DAYS = 7
Role = Literal["owner", "pm", "researcher", "viewer"]
InviteRole = Literal["pm", "researcher", "viewer"]  # an owner is never made by invite
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# What the database functions say when they refuse, and how that reaches the person.
REFUSALS = {
    "not_a_member": (404, "Workspace not found"),
    "not_allowed": (403, "Only an owner or PM can do that"),
    "owner_only": (403, "Only an owner can change or remove an owner"),
    "last_owner": (409, "A workspace needs at least one owner. Make someone else an owner first"),
    "member_not_found": (404, "That person is not a member of this workspace"),
    "bad_role": (422, "That is not a role"),
    "not_authenticated": (401, "Sign in first"),
    "invite_not_found": (404, "This invite link is not valid"),
    "invite_revoked": (410, "This invite was withdrawn. Ask for a new one"),
    "invite_used": (410, "This invite has already been used"),
    "invite_expired": (410, "This invite has expired. Ask for a new one"),
    "invite_wrong_email": (403, "This invite was sent to a different email address. Sign in with the address it was sent to"),
}


@contextmanager
def refusals():
    """Turn what a database function raised on purpose into the right HTTP answer."""
    try:
        yield
    except psycopg.errors.RaiseException as exc:
        status, message = REFUSALS.get(exc.diag.message_primary or "", (400, "That could not be done"))
        raise HTTPException(status, message) from exc


class MemberOut(BaseModel):
    user_id: UUID
    name: str
    email: str | None
    role: Role
    joined_at: datetime
    is_you: bool


class InviteIn(BaseModel):
    email: str
    role: InviteRole

    @field_validator("email")
    @classmethod
    def tidy(cls, value: str) -> str:
        value = value.strip().lower()
        if not EMAIL.match(value) or len(value) > 254:
            raise ValueError("Enter an email address")
        return value


class InviteOut(BaseModel):
    id: UUID
    email: str
    role: InviteRole
    created_at: datetime
    expires_at: datetime


class InviteCreated(BaseModel):
    invite: InviteOut
    link: str  # shown once: only a hash of the token is kept, so it cannot be shown again
    emailed: bool  # false when the server could not send it; the inviter then shares the link themselves


class MyInviteOut(BaseModel):
    id: UUID
    workspace_id: UUID
    workspace_name: str
    role: InviteRole
    invited_by_name: str | None
    expires_at: datetime


class InvitePreviewOut(BaseModel):
    workspace_name: str
    role: InviteRole
    invited_by_name: str | None
    expires_at: datetime
    state: Literal["open", "expired", "used", "revoked"]


class AcceptIn(BaseModel):
    token: str


class JoinedOut(BaseModel):
    workspace_id: UUID
    role: Role


class RolePatch(BaseModel):
    role: Role


class RoleOut(BaseModel):
    user_id: UUID
    role: Role


@router.get("/workspaces/{workspace_id}/members", response_model=list[MemberOut])
def list_members(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    """Everyone in the workspace, owners first. Any member may ask."""
    with refusals(), user_tx(user.id) as conn:
        rows = conn.execute("select * from list_members(%s)", (workspace_id,)).fetchall()
    return [{"user_id": r["member_id"], "name": r["member_name"], "email": r["member_email"], "role": r["member_role"],
             "joined_at": r["joined_at"], "is_you": r["member_id"] == user.id} for r in rows]


@router.get("/workspaces/{workspace_id}/invites", response_model=list[InviteOut])
def list_invites(workspace_id: UUID, user: AuthUser = Depends(current_user)):
    """The invites that are still open, newest first. Owners and PMs only."""
    with user_tx(user.id) as conn:
        require_manager(conn, workspace_id, user.id, "see invites")
        return conn.execute(
            """select id, email, role, created_at, expires_at from workspace_invites
               where workspace_id = %s and accepted_at is null and revoked_at is null and expires_at > now() order by created_at desc""",
            (workspace_id,)).fetchall()


def _email_invite(to: str, workspace: str, inviter: str, role: str, link: str) -> bool:
    html, text = render_invite(workspace, inviter, role, link, INVITE_DAYS)
    try:
        send_mail(get_settings(), to, f"{inviter} invited you to {workspace} on Synapsed", html, text)
        return True
    except MailNotConfigured:
        return False
    except Exception:  # a failed send must not lose the invite: the inviter can share the link
        logger.warning("Could not send an invite email", exc_info=True)
        return False


@router.post("/workspaces/{workspace_id}/invites", status_code=201, response_model=InviteCreated)
def invite(workspace_id: UUID, body: InviteIn, user: AuthUser = Depends(limited("invite"))):
    """Invite someone by email. An earlier open invite to the same address is withdrawn, so inviting again is also how to resend."""
    token = secrets.token_urlsafe(32)
    with refusals(), user_tx(user.id) as conn:
        require_manager(conn, workspace_id, user.id, "invite people")
        members = conn.execute("select * from list_members(%s)", (workspace_id,)).fetchall()
        if any((m["member_email"] or "").lower() == body.email for m in members):
            raise HTTPException(409, "That person is already a member")
        inviter = next((m["member_name"] for m in members if m["member_id"] == user.id), "Someone")
        conn.execute(
            "update workspace_invites set revoked_at = now() where workspace_id = %s and email = %s and accepted_at is null and revoked_at is null",
            (workspace_id, body.email))
        row = conn.execute(
            f"""insert into workspace_invites (workspace_id, email, role, token_hash, invited_by, expires_at)
                values (%s, %s, %s, %s, %s, now() + interval '{INVITE_DAYS} days') returning id, email, role, created_at, expires_at""",
            (workspace_id, body.email, body.role, hash_token(token), user.id)).fetchone()
        workspace = conn.execute("select name from workspaces where id = %s", (workspace_id,)).fetchone()["name"]
    link = f"{get_settings().public_web_url.rstrip('/')}/invite/{token}"
    return {"invite": row, "link": link, "emailed": _email_invite(body.email, workspace, inviter, body.role, link)}


@router.delete("/invites/{invite_id}", status_code=204)
def withdraw_invite(invite_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Withdraw an open invite; its link stops working. Owners and PMs only (anyone else cannot see it, so it is a 404)."""
    with user_tx(user.id) as conn:
        row = conn.execute(
            "update workspace_invites set revoked_at = now() where id = %s and accepted_at is null and revoked_at is null returning id", (invite_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Invite not found")


@router.patch("/workspaces/{workspace_id}/members/{member_id}", response_model=RoleOut)
def change_role(workspace_id: UUID, member_id: UUID, body: RolePatch, user: AuthUser = Depends(current_user)):
    with refusals(), user_tx(user.id) as conn:
        conn.execute("select set_member_role(%s, %s, %s)", (workspace_id, member_id, body.role))
    return {"user_id": member_id, "role": body.role}


@router.delete("/workspaces/{workspace_id}/members/{member_id}", status_code=204)
def remove_member(workspace_id: UUID, member_id: UUID, user: AuthUser = Depends(current_user)) -> None:
    """Remove a member, or leave (when `member_id` is you)."""
    with refusals(), user_tx(user.id) as conn:
        conn.execute("select remove_member(%s, %s)", (workspace_id, member_id))


@router.get("/me/invites", response_model=list[MyInviteOut])
def my_invites(user: AuthUser = Depends(current_user)):
    """Open invites sent to the signed-in person's verified email."""
    with user_tx(user.id) as conn:
        rows = conn.execute("select * from my_invites()").fetchall()
    return [{"id": r["invite_id"], "workspace_id": r["invite_workspace"], "workspace_name": r["workspace_name"], "role": r["invite_role"],
             "invited_by_name": r["invited_by_name"], "expires_at": r["invite_expires"]} for r in rows]


@router.get("/invites/preview", response_model=InvitePreviewOut)
def preview_invite(token: str, response: Response):
    """Public: what an invite link is for, so the page can say it before anyone signs in. The token is the secret; the email is not shown."""
    with get_pool().connection() as conn:
        row = conn.execute("select * from invite_preview(%s)", (hash_token(token),)).fetchone()
    if row is None:
        raise HTTPException(404, "This invite link is not valid")
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    return {"workspace_name": row["workspace_name"], "role": row["invite_role"], "invited_by_name": row["invited_by_name"],
            "expires_at": row["invite_expires"], "state": row["invite_state"]}


@router.post("/invites/accept", response_model=JoinedOut)
def accept_by_token(body: AcceptIn, user: AuthUser = Depends(current_user)):
    """Join the workspace an invite link is for. The signed-in address must be the one it was sent to."""
    with refusals(), user_tx(user.id) as conn:
        row = conn.execute("select * from accept_invite(%s)", (hash_token(body.token),)).fetchone()
    return {"workspace_id": row["joined_workspace"], "role": row["joined_role"]}


@router.post("/invites/{invite_id}/accept", response_model=JoinedOut)
def accept_by_id(invite_id: UUID, user: AuthUser = Depends(current_user)):
    """The same, for an invite shown in the app (no link needed)."""
    with refusals(), user_tx(user.id) as conn:
        row = conn.execute("select * from accept_invite_by_id(%s)", (invite_id,)).fetchone()
    return {"workspace_id": row["joined_workspace"], "role": row["joined_role"]}
