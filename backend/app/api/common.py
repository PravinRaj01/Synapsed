from uuid import UUID

from fastapi import HTTPException

from app.core.database import user_tx


OWNER_ROLES = ("owner",)
MANAGER_ROLES = ("owner", "pm")
# Everyone who may add and judge evidence: sources, analysis, personas, PRDs. A viewer only reads, asks questions and exports.
CONTRIBUTOR_ROLES = ("owner", "pm", "researcher")
_WHO = {OWNER_ROLES: "an owner", MANAGER_ROLES: "an owner or PM", CONTRIBUTOR_ROLES: "an owner, PM or researcher"}


def require_role(conn, workspace_id: UUID, user_id: UUID, roles: tuple[str, ...], what: str = "change this") -> None:
    """404 unless the user is in the workspace, 403 unless their role is one of `roles`. Runs in the caller's transaction."""
    row = conn.execute("select role from workspace_members where workspace_id = %s and user_id = %s", (workspace_id, user_id)).fetchone()
    if row is None:
        raise HTTPException(404, "Workspace not found")
    if row["role"] not in roles:
        raise HTTPException(403, f"Only {_WHO.get(tuple(roles), 'some roles')} can {what}")


def require_manager(conn, workspace_id: UUID, user_id: UUID, what: str = "change this") -> None:
    """404 unless the user is in the workspace, 403 unless they are an owner or PM. Runs in the caller's transaction."""
    require_role(conn, workspace_id, user_id, MANAGER_ROLES, what)


def require_campaign_roles(conn, campaign_id: UUID, user_id: UUID, roles: tuple[str, ...], what: str = "change this") -> UUID:
    """require_role for the campaign's workspace (404 if the campaign is not the user's); returns the workspace id."""
    row = conn.execute("select workspace_id from campaigns where id = %s", (campaign_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Campaign not found")
    require_role(conn, row["workspace_id"], user_id, roles, what)
    return row["workspace_id"]


def require_campaign_manager(conn, campaign_id: UUID, user_id: UUID, what: str = "change this") -> UUID:
    """require_manager for the campaign's workspace (404 if the campaign is not the user's); returns the workspace id."""
    return require_campaign_roles(conn, campaign_id, user_id, MANAGER_ROLES, what)


def require_campaign(user_id: UUID, campaign_id: UUID) -> None:
    """404 unless the campaign exists and belongs to one of the user's workspaces (RLS)."""
    with user_tx(user_id) as conn:
        if not conn.execute("select 1 from campaigns where id = %s", (campaign_id,)).fetchone():
            raise HTTPException(404, "Campaign not found")


def require_campaign_role(user_id: UUID, campaign_id: UUID, roles: tuple[str, ...], what: str = "change this") -> None:
    """require_campaign that also checks the role, in its own transaction (for a handler that has none open yet)."""
    with user_tx(user_id) as conn:
        require_campaign_roles(conn, campaign_id, user_id, roles, what)


def require_role_for_row(user_id: UUID, sql: str, params: tuple, roles: tuple[str, ...], what: str, missing: str) -> None:
    """Check the role for the campaign of one row. `sql` must select that row's `campaign_id`; `missing` is the 404 text when there is no such row."""
    with user_tx(user_id) as conn:
        row = conn.execute(sql, params).fetchone()
        if row is None:
            raise HTTPException(404, missing)
        require_campaign_roles(conn, row["campaign_id"], user_id, roles, what)
