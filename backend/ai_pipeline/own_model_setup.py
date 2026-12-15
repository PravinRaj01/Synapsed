"""Setting up a workspace's own model: the connection test, and re-embedding its passages when the model changes.

The test makes a few small calls and says, in plain words, what works. Chat, JSON, tool calls and 768-number
embeddings are required: analysis, the clustering agent and chat need them. Image reading and transcription are
checked only when asked for.

Re-embedding runs in steps of at most STEP_SECONDS, each started by a request, and saves its place after every
batch, so a step that is cut off (a serverless time limit, a deploy) loses at most one batch and the next continues.
"""

import io
import json
import logging
import time
import wave
from dataclasses import dataclass, replace

from ai_pipeline import own_model
from ai_pipeline.embedder import DIMENSIONS, embed_own, embed_texts
from ai_pipeline.own_model import OwnModel
from ai_pipeline.providers import AllProvidersFailed, complete, parse_json_reply

logger = logging.getLogger("synapsed.own_model")

STEP_SECONDS = 40
# A step holds the row this long, so two browsers never run one at once. Longer than a step can take (its last batch may
# start just before STEP_SECONDS and wait up to a request timeout), so it only lapses when a step died part way.
LEASE_SECONDS = 150
BATCH = 50
# A 1x1 white PNG: enough to see whether the endpoint accepts an image at all.
PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC"
WEATHER_TOOL = {
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "The weather in a city.",
        "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]},
    },
}


@dataclass
class Check:
    key: str
    label: str
    required: bool
    ok: bool = False
    detail: str = ""

    def as_dict(self) -> dict:
        return {"key": self.key, "label": self.label, "required": self.required, "ok": self.ok, "detail": self.detail}


def _reason(exc: Exception) -> str:
    if isinstance(exc, AllProvidersFailed) and exc.failures:
        return exc.failures[0].removeprefix("workspace: ")
    return str(exc) or type(exc).__name__


def _silence_wav() -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(16000)
        out.writeframes(b"\x00\x00" * 16000)
    return buffer.getvalue()


def run_checks(model: OwnModel) -> tuple[OwnModel, list[Check]]:
    """Test the endpoint. Returns the model with what the test found (JSON mode, the dimensions parameter) and the
    checks. Nothing here touches the database."""
    checks: list[Check] = []
    try:
        own_model.check_endpoint(model.base_url)
    except own_model.OwnModelError as exc:
        return model, [Check("address", "The address can be reached", True, False, exc.message)]
    previous = own_model.current()
    try:
        own_model.use(model)
        chat = Check("chat", "Answers a question", True)
        try:
            reply = complete([{"role": "user", "content": "Reply with the single word OK."}], [], max_tokens=300, json_mode=False)
            chat.ok, chat.detail = True, f"{model.chat_model} answered."
        except AllProvidersFailed as exc:
            chat.detail = _reason(exc)
        checks.append(chat)

        json_check = Check("json", "Answers in JSON", True)
        ask = [{"role": "user", "content": 'Reply with exactly this JSON object and nothing else: {"ok": true}'}]
        for json_mode in (True, False):  # with response_format first; some servers refuse it, so try without
            own_model.use(replace(model, json_mode=json_mode))
            try:
                reply = complete(ask, [], max_tokens=300, json_mode=True)
                if parse_json_reply(reply.text).get("ok") is True:
                    model = replace(model, json_mode=json_mode)
                    json_check.ok = True
                    json_check.detail = "JSON mode works." if json_mode else "Answers in JSON when asked (JSON mode is not supported)."
                    break
                json_check.detail = "The reply was not the JSON that was asked for."
            except (AllProvidersFailed, ValueError, AttributeError, json.JSONDecodeError) as exc:
                json_check.detail = _reason(exc)
        own_model.use(model)
        checks.append(json_check)

        tools = Check("tools", "Calls tools", True)
        try:
            reply = complete([{"role": "user", "content": "Use the get_weather tool for Kuala Lumpur."}], [],
                             max_tokens=300, json_mode=False, tools=[WEATHER_TOOL])
            tools.ok = any(call.name == "get_weather" for call in reply.tool_calls)
            tools.detail = "Tool calls work." if tools.ok else "It answered in text instead of calling the tool. The clustering agent and chat look-ups need tool calls."
        except AllProvidersFailed as exc:
            tools.detail = _reason(exc)
        checks.append(tools)

        embed = Check("embeddings", f"Embeds text as {DIMENSIONS} numbers", True)
        for dimensions in (False, True):
            candidate = replace(model, embed_dimensions=dimensions)
            try:
                embed_own(candidate, ["Exports time out on large accounts"])
                model, embed.ok = candidate, True
                embed.detail = f"{model.embed_model} returns {DIMENSIONS} numbers" + (" when asked for them." if dimensions else ".")
                break
            except AllProvidersFailed as exc:
                embed.detail = _reason(exc)
                if "numbers" not in embed.detail:  # not a size problem: asking for 768 will not help
                    break
        if not embed.ok and "numbers" in embed.detail:
            embed.detail += f". Pick a model that returns {DIMENSIONS}, or one that accepts the dimensions setting."
        checks.append(embed)

        if model.vision:
            vision = Check("vision", "Reads images", False)
            try:
                complete([{"role": "user", "content": [{"type": "text", "text": "Reply with the single word OK."},
                                                       {"type": "image_url", "image_url": {"url": PIXEL}}]}],
                         [], max_tokens=300, json_mode=False)
                vision.ok, vision.detail = True, "Images are accepted."
            except AllProvidersFailed as exc:
                vision.detail = _reason(exc)
            checks.append(vision)

        if model.transcribe_model:
            audio = Check("transcription", "Transcribes recordings", False)
            try:
                response = own_model.post(
                    f"{model.base_url}/audio/transcriptions", model.api_key,
                    files={"file": ("silence.wav", _silence_wav())},
                    data={"model": model.transcribe_model, "response_format": "text"},
                )
                audio.ok = response.status_code == 200
                audio.detail = f"{model.transcribe_model} answered." if audio.ok else f"HTTP {response.status_code}"
            except own_model.OwnModelError as exc:
                audio.detail = exc.message
            except Exception as exc:  # httpx errors
                audio.detail = type(exc).__name__
            checks.append(audio)
    finally:
        own_model.use(previous)
    return model, checks


def passed(checks: list[Check]) -> bool:
    """Every check that ran: the optional ones only run when image reading or transcription was asked for."""
    return bool(checks) and all(c.ok for c in checks)


# ---------------------------------------------------------------- re-embedding

_TABLES = {
    "chunks": ("resource_chunks",
               "select x.id, x.content as text from resource_chunks x join resources r on r.id = x.resource_id "
               "join campaigns c on c.id = r.campaign_id where c.workspace_id = %s and x.id > %s order by x.id limit %s"),
    "insights": ("insights",
                 "select x.id, x.summary_text as text from insights x join campaigns c on c.id = x.campaign_id "
                 "where c.workspace_id = %s and x.id > %s order by x.id limit %s"),
}
_ORDER = ["chunks", "insights"]
_FIRST_ID = "00000000-0000-0000-0000-000000000000"


def count_vectors(conn, workspace_id) -> int:
    return conn.execute(
        """select (select count(*) from resource_chunks x join resources r on r.id = x.resource_id
                   join campaigns c on c.id = r.campaign_id where c.workspace_id = %(w)s)
                + (select count(*) from insights x join campaigns c on c.id = x.campaign_id where c.workspace_id = %(w)s) as n""",
        {"w": workspace_id},
    ).fetchone()["n"]


def reembed_step(tx, workspace_id: str, target: OwnModel | None, identity: str, clock=time.monotonic) -> dict:
    """Re-embed the workspace's passages and insights for up to STEP_SECONDS with `target` (None: the shared model).

    `tx` opens a transaction (database.user_tx bound to the user). Returns the progress row. On an error the state
    becomes 'failed' with the reason, and the next step continues from the saved place."""
    from pgvector import Vector
    from psycopg.types.json import Jsonb

    from app.api.notifications import notify_workspace

    deadline = clock() + STEP_SECONDS
    with tx() as conn:
        row = conn.execute(
            """update workspace_models set reembed_lease_until = now() + make_interval(secs => %s)
               where workspace_id = %s and reembed_state <> 'idle'
                 and (reembed_lease_until is null or reembed_lease_until < now())
               returning reembed_cursor, reembed_done, version""", (LEASE_SECONDS, workspace_id)).fetchone()
        if row is None:
            state = conn.execute("select reembed_state from workspace_models where workspace_id = %s", (workspace_id,)).fetchone()
            return {"state": "idle" if state is None or state["reembed_state"] == "idle" else "busy"}
    version = row["version"]
    link = "/settings/ai-models"
    cursor = row["reembed_cursor"] or {"table": _ORDER[0], "after": _FIRST_ID}
    done = row["reembed_done"]
    previous = own_model.current()
    own_model.use(target)
    try:
        while True:  # at least one batch a step, then as many as fit before the deadline
            table, select = _TABLES[cursor["table"]]
            with tx() as conn:
                rows = conn.execute(select, (workspace_id, cursor["after"], BATCH)).fetchall()
            if not rows:
                position = _ORDER.index(cursor["table"])
                if position + 1 == len(_ORDER):
                    with tx() as conn:
                        conn.execute(
                            """update workspace_models set reembed_state = 'idle', reembed_cursor = null, reembed_error = null,
                                   embedded_with = %s, reembed_done = reembed_total, reembed_lease_until = null
                               where workspace_id = %s""",
                            (identity, workspace_id),
                        )
                        notify_workspace(conn, workspace_id, f"reembed:{version}:done", "Sources re-read with the new AI models",
                                         "Chat, search and analysis are back.", link)
                    return {"state": "idle"}
                cursor = {"table": _ORDER[position + 1], "after": _FIRST_ID}
                continue
            vectors = embed_texts([r["text"] or "" for r in rows])
            cursor = {"table": cursor["table"], "after": str(rows[-1]["id"])}
            done += len(rows)
            with tx() as conn:
                for r, vector in zip(rows, vectors):
                    conn.execute(f"update {table} set embedding = %s where id = %s", (Vector(vector), r["id"]))
                conn.execute(
                    """update workspace_models set reembed_state = 'running', reembed_cursor = %s, reembed_done = %s,
                           reembed_error = null where workspace_id = %s""",
                    (Jsonb(cursor), done, workspace_id),
                )
            if clock() >= deadline:
                return {"state": "running"}
    except Exception as exc:
        reason = _reason(exc)[:300]
        with tx() as conn:
            conn.execute("""update workspace_models set reembed_state = 'failed', reembed_error = %s, reembed_lease_until = null
                            where workspace_id = %s""", (reason, workspace_id))
            notify_workspace(conn, workspace_id, f"reembed:{version}:failed", "Re-reading sources with the new AI models stopped",
                             f"{reason.rstrip('.')}. Chat, search and analysis stay paused until an owner continues it in Settings, AI models.",
                             link)
        return {"state": "failed", "error": reason}
    finally:
        own_model.use(previous)
        try:
            with tx() as conn:  # free the row for the next step (already done when it finished or failed)
                conn.execute("update workspace_models set reembed_lease_until = null where workspace_id = %s", (workspace_id,))
        except Exception:  # the lease lapses by itself
            logger.warning("Could not release the re-embed lease of workspace %s", workspace_id)
