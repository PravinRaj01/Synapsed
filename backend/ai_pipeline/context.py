"""What the AI is told about the user's own product, taken from the setup answers (workspace profile and campaign goal)."""

import psycopg

CONTEXT_SQL = """
    select w.company, w.industry, w.domain as product, w.target_audience as audience, c.goal
    from campaigns c join workspaces w on w.id = c.workspace_id where c.id = %s
"""

LABELS = [
    ("company", "Company"), ("industry", "Industry"), ("product", "The product"),
    ("audience", "Who it is for"), ("goal", "What this research wants to learn"),
]


def product_context(conn: psycopg.Connection, campaign_id) -> dict:
    """Company, industry, product, audience and campaign goal; blank values are None. Empty dict if the campaign is not visible."""
    row = conn.execute(CONTEXT_SQL, (campaign_id,)).fetchone()
    return {k: (" ".join(str(v).split()) or None) if v else None for k, v in row.items()} if row else {}


def context_lines(context: dict) -> str:
    """A short PRODUCT CONTEXT block for a prompt, leaving out blank fields; empty when nothing is known."""
    lines = [f"{label}: {context[key]}" for key, label in LABELS if context.get(key)]
    return "PRODUCT CONTEXT:\n" + "\n".join(lines) if lines else ""
