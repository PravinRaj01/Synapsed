from uuid import UUID

from fastapi import HTTPException

from app.core.database import user_tx


MANAGER_ROLES = ("owner", "pm")


def require_manager(conn, workspace_id: UUID, user_id: UUID, what: str = "change this") -> None:
    """404 unless the user is in the workspace, 403 unless they are an owner or PM. Runs in the caller's transaction."""
    row = conn.execute("select role from workspace_members where workspace_id = %s and user_id = %s", (workspace_id, user_id)).fetchone()
    if row is None:
        raise HTTPException(404, "Workspace not found")
    if row["role"] not in MANAGER_ROLES:
        raise HTTPException(403, f"Only an owner or PM can {what}")


def require_campaign_manager(conn, campaign_id: UUID, user_id: UUID, what: str = "change this") -> UUID:
    """require_manager for the campaign's workspace (404 if the campaign is not the user's); returns the workspace id."""
    row = conn.execute("select workspace_id from campaigns where id = %s", (campaign_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Campaign not found")
    require_manager(conn, row["workspace_id"], user_id, what)
    return row["workspace_id"]


def require_campaign(user_id: UUID, campaign_id: UUID) -> None:
    """404 unless the campaign exists and belongs to one of the user's workspaces (RLS)."""
    with user_tx(user_id) as conn:
        if not conn.execute("select 1 from campaigns where id = %s", (campaign_id,)).fetchone():
            raise HTTPException(404, "Campaign not found")
