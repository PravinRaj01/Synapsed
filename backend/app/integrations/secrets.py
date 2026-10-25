"""Encrypting stored integration tokens, and signing the short-lived `state` of an OAuth round trip."""

import base64
import hashlib
import hmac
import json
import time

from cryptography.fernet import Fernet, InvalidToken

STATE_SECONDS = 600


class SecretsError(Exception):
    """A token or state that cannot be trusted."""


def _fernet(key: str) -> Fernet:
    try:
        return Fernet(key.encode())
    except (ValueError, TypeError) as exc:
        raise SecretsError("INTEGRATIONS_SECRET_KEY is not a valid Fernet key") from exc


def encrypt(key: str, plain: str) -> str:
    return _fernet(key).encrypt(plain.encode()).decode()


def decrypt(key: str, token: str) -> str:
    try:
        return _fernet(key).decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise SecretsError("A stored token could not be decrypted") from exc


def _sign(key: str, body: bytes) -> bytes:
    return hmac.new(hashlib.sha256(b"state:" + key.encode()).digest(), body, hashlib.sha256).digest()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign_state(key: str, payload: dict, now: float | None = None) -> str:
    body = json.dumps({**payload, "exp": int((now if now is not None else time.time()) + STATE_SECONDS)}, separators=(",", ":")).encode()
    return f"{_b64(body)}.{_b64(_sign(key, body))}"


def verify_state(key: str, state: str, now: float | None = None) -> dict:
    try:
        body_part, sig_part = state.split(".", 1)
        body, sig = _unb64(body_part), _unb64(sig_part)
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError) as exc:
        raise SecretsError("The sign-in link is malformed") from exc
    if not hmac.compare_digest(sig, _sign(key, body)):
        raise SecretsError("The sign-in link was not issued by this server")
    if not isinstance(payload, dict) or payload.get("exp", 0) < (now if now is not None else time.time()):
        raise SecretsError("The sign-in link has expired")
    return payload
