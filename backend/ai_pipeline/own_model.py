"""A workspace's own model endpoint ("bring your own model", issue #306).

A workspace can point all of its AI work at its own OpenAI-compatible endpoint. While that is on, chat, analysis,
embeddings, and (when allowed) image reading and transcription go there and nowhere else: there is no fallback to the
shared providers, because the point is that the workspace's text never reaches them.

The model in use is held in a context variable. A request handler that calls a model sets it first, with
`use_for_campaign`; `providers.complete`, `embedder.embed_texts`, `ocr.read_text` and `transcribe.transcribe` read it.
A new thread does not inherit context variables, so work started in a thread (an analysis run) must call `use` itself.
"""

import ipaddress
import socket
from contextvars import ContextVar
from dataclasses import dataclass
from urllib.parse import urlparse
from uuid import UUID

from app.core.config import get_settings
from app.core.database import user_tx

SHARED = "shared"  # embedded_with for vectors made by the shared embedding model


class OwnModelError(Exception):
    """A reason, fit to show the user, why the workspace's own model cannot be used for this request."""

    def __init__(self, message: str, status: int = 503):
        super().__init__(message)
        self.message, self.status = message, status


@dataclass(frozen=True)
class OwnModel:
    workspace_id: str
    base_url: str  # https://host/v1, without a trailing slash
    api_key: str
    chat_model: str
    embed_model: str
    embed_dimensions: bool = False  # send dimensions=768 with embedding requests
    vision: bool = False
    transcribe_model: str | None = None
    json_mode: bool = False
    version: int = 1

    @property
    def embed_identity(self) -> str:
        """What the stored vectors were made with, as kept in workspace_models.embedded_with."""
        return f"own:{self.base_url}|{self.embed_model}|{int(self.embed_dimensions)}"


_current: ContextVar[OwnModel | None] = ContextVar("own_model", default=None)


def current() -> OwnModel | None:
    """The workspace's own model for this request, or None for the shared providers."""
    return _current.get()


def use(model: OwnModel | None) -> None:
    _current.set(model)


def check_endpoint(url: str) -> None:
    """Refuse anything but an https URL whose host resolves only to public addresses (so a workspace cannot make the
    server call its own network, a cloud metadata address or localhost). Checked before every call, not only on save."""
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise OwnModelError("The endpoint must be an https:// address.", 422)
    if parsed.username or parsed.password:
        raise OwnModelError("Put the key in the key box, not in the address.", 422)
    try:
        infos = socket.getaddrinfo(parsed.hostname, parsed.port or 443, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError) as exc:
        raise OwnModelError(f"{parsed.hostname} could not be found.", 422) from exc
    if not infos or not all(ipaddress.ip_address(info[4][0]).is_global for info in infos):
        raise OwnModelError(
            f"{parsed.hostname} is a private or local address. Synapsed can only call endpoints on the public internet.", 422
        )


def normalize_url(url: str) -> str:
    return url.strip().rstrip("/")


def from_row(row: dict) -> OwnModel:
    from app.integrations.secrets import SecretsError, decrypt

    try:
        key = decrypt(get_settings().integrations_secret_key, row["api_key"])
    except SecretsError as exc:
        raise OwnModelError("The key for this workspace's model could not be read. Enter it again in Settings → AI models.") from exc
    return OwnModel(
        str(row["workspace_id"]), row["base_url"], key, row["chat_model"], row["embed_model"], row["embed_dimensions"],
        row["vision"], row["transcribe_model"], row["json_mode"], row["version"],
    )


_FOR_CAMPAIGN = """select wm.* from workspace_models wm join campaigns c on c.workspace_id = wm.workspace_id
                   where c.id = %s"""


def use_for_campaign(user_id: UUID | str, campaign_id: UUID | str, *, needs_search: bool = False, conn=None) -> OwnModel | None:
    """Look up the campaign's workspace model and use it for the rest of this request (pass `conn` inside a transaction).

    With `needs_search`, refuse while the workspace's passages are being re-embedded: until that finishes, its vectors
    come from two models and a search would compare things that cannot be compared."""
    if conn is None:
        with user_tx(user_id) as own_conn:
            row = own_conn.execute(_FOR_CAMPAIGN, (campaign_id,)).fetchone()
    else:
        row = conn.execute(_FOR_CAMPAIGN, (campaign_id,)).fetchone()
    if row is None:
        use(None)
        return None
    if needs_search and row["reembed_state"] != "idle":
        done = f" ({row['reembed_done'] * 100 // max(row['reembed_total'], 1)}% done)" if row["reembed_state"] == "running" else ""
        raise OwnModelError(
            f"This workspace's sources are being re-read with its new model{done}. Search, chat and analysis come back "
            "when that finishes; it continues from Settings → AI models.",
            409,
        )
    model = from_row(row) if row["enabled"] else None
    use(model)
    return model
