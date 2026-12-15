"""Bring your own model (issue #306): a workspace's own endpoint, and the promise that nothing of its goes elsewhere.

The unit tests need no database. The API tests (skipped without DATABASE_URL) run every route that calls a model on a
demo campaign whose workspace uses a fake OpenAI-compatible endpoint, and fail on any request to a shared provider.
"""

import json
import socket
from types import SimpleNamespace
from uuid import uuid4

import httpx
import psycopg
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from ai_pipeline import embedder, own_model, own_model_setup, providers
from ai_pipeline.own_model import OwnModel, OwnModelError
from ai_pipeline.providers import OwnModelFailed, complete
from app.ingestion import ocr, transcribe
from app.ingestion.parsers import IngestError

OWN = "https://llm.acme.example/v1"
OWN_HOST = "llm.acme.example"
OWN_IP = "93.184.216.34"
SHARED_HOSTS = ("api.groq.com", "generativelanguage.googleapis.com", "api.sea-lion.ai")
MODEL = OwnModel("w1", OWN, "sk-own-1234", "acme-chat", "acme-embed")


class Reply:
    def __init__(self, status: int, body=None, text: str = ""):
        self.status_code, self._body, self.text = status, body, text
        self.headers = {"content-type": "application/json" if body is not None else "text/plain"}

    def json(self):
        return self._body


class FakeEndpoint:
    """An OpenAI-compatible server at OWN, and a tripwire for everything else."""

    def __init__(self, dims: int = 768, json_mode_refused: bool = False, tools: bool = True, fail: int | None = None):
        self.dims, self.json_mode_refused, self.tools, self.fail = dims, json_mode_refused, tools, fail
        self.calls: list[tuple[str, dict | None]] = []  # answered requests
        self.failed: list[str] = []  # requests answered with the `fail` status
        self.shared: list[str] = []
        self.pinned: list[tuple[str, str]] = []  # (Host header, SNI name) of each call made at the checked address

    def post(self, url, json=None, headers=None, files=None, data=None, extensions=None):
        if url.startswith(f"https://{OWN_IP}/"):  # the workspace's endpoint, reached at the address that was checked
            self.pinned.append((headers["Host"], extensions["sni_hostname"]))
            url = f"https://{headers['Host']}" + url[len(f"https://{OWN_IP}"):]
        if not url.startswith(OWN):
            self.shared.append(url)
            raise AssertionError(f"request to a shared provider: {url}")
        assert headers["Authorization"] == f"Bearer {MODEL.api_key}"
        if self.fail:
            self.failed.append(url)
            return Reply(self.fail, {"error": "down"})
        self.calls.append((url, json if json is not None else {"form": data, "files": list(files or {})}))
        path = url[len(OWN):]
        if path == "/embeddings":
            size = 768 if json.get("dimensions") == 768 else self.dims
            return Reply(200, {"data": [{"index": i, "embedding": [0.1] * size} for i in range(len(json["input"]))][::-1]})
        if path == "/audio/transcriptions":
            return Reply(200, None, "Exports keep timing out.")
        if json.get("response_format") and self.json_mode_refused:
            return Reply(400, {"error": "response_format not supported"})
        if json.get("tools") and self.tools:
            message = {"content": None, "tool_calls": [{"id": "c1", "type": "function",
                                                        "function": {"name": json["tools"][0]["function"]["name"], "arguments": "{}"}}]}
        else:
            message = {"content": '{"ok": true, "items": []}'}
        return Reply(200, {"choices": [{"message": message, "finish_reason": "stop"}], "usage": {"total_tokens": 10}})


@pytest.fixture
def endpoint(monkeypatch):
    fake = FakeEndpoint()
    monkeypatch.setattr(providers, "_http", lambda: fake)  # the shared providers: any call is a leak
    monkeypatch.setattr(own_model, "_client", lambda host, ip: fake)
    real = socket.getaddrinfo

    def resolve(host, *args, **kwargs):
        if host == OWN_HOST:
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (OWN_IP, 443))]
        return real(host, *args, **kwargs)

    monkeypatch.setattr(own_model.socket, "getaddrinfo", resolve)

    def shared(name):
        def refuse(*args, **kwargs):
            fake.shared.append(name)
            raise AssertionError(f"{name} was called")
        return refuse

    monkeypatch.setattr(embedder, "_client", shared("gemini embeddings"))
    monkeypatch.setattr(ocr, "_client", shared("gemini vision"))
    monkeypatch.setattr(transcribe, "_groq", shared("groq whisper"))
    yield fake
    own_model.use(None)


# ---------------------------------------------------------------- the address guard

@pytest.mark.parametrize("url, reason", [
    ("http://llm.acme.example/v1", "https://"),
    ("https://user:pw@llm.acme.example/v1", "key box"),
    ("https://localhost/v1", "private or local"),
    ("https://127.0.0.1/v1", "private or local"),
    ("https://10.0.0.8/v1", "private or local"),
    ("https://169.254.169.254/latest", "private or local"),
    ("https://[::1]/v1", "private or local"),
    ("https://no-such-host.invalid/v1", "could not be found"),
])
def test_only_public_https_endpoints_are_called(url, reason):
    with pytest.raises(OwnModelError, match=reason):
        own_model.check_endpoint(url)


def test_a_name_that_resolves_to_a_private_address_is_refused(monkeypatch):
    monkeypatch.setattr(own_model.socket, "getaddrinfo", lambda *a, **k: [(2, 1, 6, "", ("10.1.2.3", 443))])
    with pytest.raises(OwnModelError, match="private or local"):
        own_model.check_endpoint(OWN)


def wire(monkeypatch, answers):
    """Send own_model.post through httpx's mock transport; `answers` are the DNS replies, one per lookup."""
    seen, lookups = [], []

    def resolve(host, port, *args, **kwargs):
        lookups.append(host)
        return [(socket.AF_INET6 if ":" in answers[len(lookups) - 1] else socket.AF_INET, socket.SOCK_STREAM, 6, "",
                 (answers[len(lookups) - 1], port))]

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"ok": True})

    monkeypatch.setattr(own_model.socket, "getaddrinfo", resolve)
    monkeypatch.setattr(own_model, "_client", lambda host, ip: httpx.Client(transport=httpx.MockTransport(handler)))
    return seen, lookups


def test_the_endpoint_is_called_at_the_address_that_was_checked(monkeypatch):
    # A rebinding name: public when checked, private if asked again. There is no second lookup to win (#343).
    seen, lookups = wire(monkeypatch, [OWN_IP, "10.0.0.5"])
    assert own_model.post(f"{OWN}/embeddings", "sk-own-1234", json={"input": ["x"]}).status_code == 200
    request = seen[0]
    assert lookups == [OWN_HOST]
    assert str(request.url) == f"https://{OWN_IP}/v1/embeddings"
    assert request.headers["host"] == OWN_HOST and request.extensions["sni_hostname"] == OWN_HOST  # TLS checks the name
    assert request.headers["authorization"] == "Bearer sk-own-1234"


def test_an_ipv6_address_and_a_port_are_kept(monkeypatch):
    seen, _ = wire(monkeypatch, ["2606:4700::6810:84e5"])
    own_model.post(f"https://{OWN_HOST}:8443/v1/chat/completions", "k", json={})
    assert str(seen[0].url) == "https://[2606:4700::6810:84e5]:8443/v1/chat/completions"
    assert seen[0].headers["host"] == f"{OWN_HOST}:8443"


def test_a_private_answer_is_refused_before_any_connection(monkeypatch):
    seen, _ = wire(monkeypatch, ["10.0.0.5"])
    with pytest.raises(OwnModelError, match="private or local"):
        own_model.post(f"{OWN}/embeddings", "k", json={})
    assert seen == []


def test_hosts_that_share_an_address_do_not_share_connections():
    assert own_model._client("a.example", OWN_IP) is own_model._client("a.example", OWN_IP)
    assert own_model._client("a.example", OWN_IP) is not own_model._client("b.example", OWN_IP)


# ---------------------------------------------------------------- calls go to the workspace's endpoint only

def test_with_an_own_model_complete_ignores_the_shared_chain(endpoint):
    own_model.use(MODEL)
    reply = complete([{"role": "user", "content": "hi"}], ["groq-fast", "gemini"], json_mode=True)
    assert reply.provider == "workspace" and reply.model == "acme-chat"
    url, body = endpoint.calls[0]
    assert url == f"{OWN}/chat/completions" and body["model"] == "acme-chat" and "response_format" not in body
    assert endpoint.shared == []


def test_json_mode_is_sent_only_when_the_test_found_it_works(endpoint):
    own_model.use(OwnModel(**{**MODEL.__dict__, "json_mode": True}))
    complete([{"role": "user", "content": "hi"}], [], json_mode=True)
    assert endpoint.calls[0][1]["response_format"] == {"type": "json_object"}


def test_a_failing_own_model_is_not_replaced_by_a_shared_one(endpoint):
    endpoint.fail = 500
    own_model.use(MODEL)
    with pytest.raises(OwnModelFailed) as caught:
        complete([{"role": "user", "content": "hi"}], ["groq-fast", "gemini", "sealion"])
    assert "HTTP 500" in caught.value.user_message and "Settings → AI models" in caught.value.user_message
    assert endpoint.failed == [f"{OWN}/chat/completions"] and endpoint.shared == []
    assert providers.failure_message(caught.value, "shared default") == caught.value.user_message
    assert providers.failure_message(providers.AllProvidersFailed(["groq: 429"]), "shared default") == "shared default"


def test_a_tool_call_history_carries_no_gemini_signature_to_the_own_model(endpoint):
    own_model.use(MODEL)
    history = [{"role": "assistant", "content": None, "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": "f", "arguments": "{}"}, "extra_content": {"google": {}}}]},
        {"role": "tool", "tool_call_id": "c1", "content": "{}"}]
    complete(history, [], json_mode=False)
    assert "extra_content" not in endpoint.calls[0][1]["messages"][0]["tool_calls"][0]


def test_embeddings_come_back_in_order_normalised_and_768_long(endpoint):
    own_model.use(MODEL)
    vectors = embedder.embed_texts(["a", "b", "c"])
    assert len(vectors) == 3 and all(len(v) == 768 for v in vectors)
    assert abs(sum(x * x for x in vectors[0]) - 1) < 1e-9
    assert endpoint.calls[0][1] == {"model": "acme-embed", "input": ["a", "b", "c"]}


def test_an_embedding_of_the_wrong_size_is_refused_with_the_size(endpoint):
    endpoint.dims = 1536
    own_model.use(MODEL)
    with pytest.raises(OwnModelFailed, match="1536 numbers"):
        embedder.embed_texts(["a"])
    own_model.use(OwnModel(**{**MODEL.__dict__, "embed_dimensions": True}))
    assert len(embedder.embed_texts(["a"])[0]) == 768
    assert endpoint.calls[-1][1]["dimensions"] == 768


def test_images_are_read_by_the_own_model_only_when_allowed(endpoint):
    own_model.use(MODEL)
    with pytest.raises(IngestError, match="image reading is off"):
        ocr.read_text(b"png", "image/png")
    own_model.use(OwnModel(**{**MODEL.__dict__, "vision": True}))
    with pytest.raises(IngestError, match="no text layer"):
        ocr.read_text(b"%PDF", "application/pdf")
    assert ocr.read_text(b"png", "image/png") == '{"ok": true, "items": []}'
    image = endpoint.calls[-1][1]["messages"][0]["content"][1]
    assert image["image_url"]["url"].startswith("data:image/png;base64,")
    assert endpoint.shared == []


def test_recordings_go_to_the_own_transcription_model_or_are_refused(endpoint):
    own_model.use(MODEL)
    with pytest.raises(IngestError, match="no transcription model"):
        transcribe.transcribe(b"RIFF", "call.wav")
    own_model.use(OwnModel(**{**MODEL.__dict__, "transcribe_model": "acme-whisper"}))
    assert transcribe.transcribe(b"RIFF", "call.wav") == "Exports keep timing out."
    url, sent = endpoint.calls[-1]
    assert url == f"{OWN}/audio/transcriptions" and sent["form"]["model"] == "acme-whisper"
    assert endpoint.shared == []


# ---------------------------------------------------------------- the connection test

def test_the_connection_test_finds_what_the_endpoint_supports(endpoint):
    endpoint.json_mode_refused, endpoint.dims = True, 1536
    model, checks = own_model_setup.run_checks(OwnModel(**{**MODEL.__dict__, "vision": True}))
    assert {c.key: c.ok for c in checks} == {"chat": True, "json": True, "tools": True, "embeddings": True, "vision": True}
    assert model.json_mode is False and model.embed_dimensions is True  # learnt: no JSON mode, ask for 768
    assert own_model_setup.passed(checks) and own_model.current() is None and endpoint.shared == []


def test_the_connection_test_says_what_is_missing(endpoint):
    endpoint.tools, endpoint.dims = False, 384
    endpoint_dims_param_ignored = FakeEndpoint.post

    def no_dimensions(self, url, json=None, **kwargs):
        if json and "dimensions" in json:
            json = {k: v for k, v in json.items() if k != "dimensions"}
        return endpoint_dims_param_ignored(self, url, json=json, **kwargs)

    endpoint.post = no_dimensions.__get__(endpoint)
    _, checks = own_model_setup.run_checks(MODEL)
    by_key = {c.key: c for c in checks}
    assert not by_key["tools"].ok and "calling the tool" in by_key["tools"].detail
    assert not by_key["embeddings"].ok and "384 numbers" in by_key["embeddings"].detail
    assert not own_model_setup.passed(checks)


def test_an_unreachable_address_stops_the_test_at_once():
    _, checks = own_model_setup.run_checks(OwnModel(**{**MODEL.__dict__, "base_url": "https://10.0.0.8/v1"}))
    assert [c.key for c in checks] == ["address"] and not checks[0].ok


# ---------------------------------------------------------------- through the API, on the demo campaign

from app.core.auth import AuthUser, current_user  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402

settings = get_settings()
needs_db = pytest.mark.skipif(not (settings.database_url and settings.database_url_admin),
                              reason="DATABASE_URL and DATABASE_URL_ADMIN are not set")


@pytest.fixture
def world(monkeypatch, endpoint):
    from app.api import ingestion

    monkeypatch.setattr(settings, "integrations_secret_key", Fernet.generate_key().decode())
    monkeypatch.setattr(ingestion.storage, "upload_bytes", lambda key, data, ct="": key)
    monkeypatch.setattr(ingestion.storage, "delete_object", lambda key: None)
    monkeypatch.setattr(settings, "rate_limit_enabled", False)
    who = SimpleNamespace(id=uuid4())
    app.dependency_overrides[current_user] = lambda: AuthUser(id=who.id)
    with TestClient(app) as client:
        ws = client.post("/api/v1/workspaces", json={"name": "Own model test", "company": "Acme", "industry": "SaaS"}).json()
        cid = client.post("/api/v1/campaigns", json={"workspace_id": ws["id"], "name": "Demo"}).json()["id"]
        assert client.post(f"/api/v1/campaigns/{cid}/demo").status_code == 201
        yield SimpleNamespace(client=client, who=who, workspace=ws["id"], campaign=cid, endpoint=endpoint)
    app.dependency_overrides.clear()
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("delete from workspaces where id = %s", (ws["id"],))


def settings_body(**extra):
    return {"base_url": OWN + "/", "api_key": MODEL.api_key, "chat_model": "acme-chat", "embed_model": "acme-embed", **extra}


def finish_reembed(world):
    for _ in range(20):
        state = world.client.post(f"/api/v1/workspaces/{world.workspace}/models/reembed").json()
        if state["reembed_state"] != "running":
            return state
    raise AssertionError("the re-embed did not finish")


@needs_db
def test_turning_it_on_re_embeds_and_then_nothing_reaches_a_shared_provider(world):
    c, w, cid = world.client, world.workspace, world.campaign
    assert c.get(f"/api/v1/workspaces/{w}/models").json()["mode"] == "shared"
    assert c.post(f"/api/v1/workspaces/{w}/models/test", json=settings_body()).json()["passed"] is True

    on = c.put(f"/api/v1/workspaces/{w}/models", json=settings_body())
    assert on.status_code == 200, on.text
    body = on.json()
    assert body["mode"] == "own" and body["key_hint"] == "1234" and body["base_url"] == OWN and "api_key" not in body
    assert body["reembed_state"] == "running" and body["reembed_total"] > 0

    paused = c.post("/api/v1/chat", json={"campaign_id": cid, "question": "What slows exports down?"})
    assert paused.status_code == 409 and "re-read" in paused.json()["detail"]  # vectors from two models: no search yet

    done = finish_reembed(world)
    assert done["reembed_state"] == "idle" and done["reembed_done"] == done["reembed_total"]
    embedded = [b for u, b in world.endpoint.calls if u.endswith("/embeddings") and b["input"] != ["Exports time out on large accounts"]]
    assert sum(len(b["input"]) for b in embedded) == done["reembed_total"]

    # Every route that calls a model, on the workspace's own endpoint.
    with psycopg.connect(settings.database_url_admin) as admin:
        item = admin.execute("select id from roadmap_items where campaign_id = %s and theme_id is not null limit 1", (cid,)).fetchone()[0]
    before = len(world.endpoint.calls)
    calls = [
        c.post("/api/v1/chat", json={"campaign_id": cid, "question": "What slows exports down?"}),
        c.get("/api/v1/search", params={"campaign_id": cid, "q": "exports"}),
        c.post(f"/api/v1/campaigns/{cid}/charts", json={"prompt": "negative sentiment by segment"}),
        c.post(f"/api/v1/campaigns/{cid}/personas/generate"),
        c.post(f"/api/v1/roadmap/{item}/prd"),
        c.post(f"/api/v1/campaigns/{cid}/roadmap/reword"),
        c.post(f"/api/v1/campaigns/{cid}/forecast/interpret", json={"prompt": "how will export complaints trend?"}),
        c.post(f"/api/v1/campaigns/{cid}/forecast", json={"horizon_weeks": 4}),
        c.post(f"/api/v1/campaigns/{cid}/executive-report/refresh"),
        c.post("/api/v1/ingest", data={"campaign_id": cid}, files={"file": ("notes.txt", b"Exports time out on large accounts, every single week.")}),
        c.post("/api/v1/ingest", data={"campaign_id": cid}, files={"file": ("call.mp3", b"ID3fake")}),
    ]
    assert all(r.status_code != 500 for r in calls), [(r.request.url.path, r.status_code) for r in calls if r.status_code == 500]
    staged = calls[-2].json()["resources"][0]["id"]
    assert c.post(f"/api/v1/resources/{staged}/approve").status_code == 200
    with c.stream("POST", "/api/v1/analyze", json={"campaign_id": cid, "resource_ids": [staged]}) as run:
        events = "".join(run.iter_text())
    assert "event: summary" in events or "event: error" in events

    assert world.endpoint.shared == []  # the promise of #306
    # Every call reached the endpoint at the address that was checked, with TLS and Host still on its name (#343).
    assert len(world.endpoint.pinned) == len(world.endpoint.calls) and set(world.endpoint.pinned) == {(OWN_HOST, OWN_HOST)}
    assert len(world.endpoint.calls) > before + 8
    assert calls[-1].status_code == 422 and "no transcription model" in calls[-1].text  # refused, not sent to Groq


@needs_db
def test_only_an_owner_changes_it_and_the_key_is_kept_for_its_own_address_only(world):
    c, w = world.client, world.workspace
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 200
    finish_reembed(world)
    other = settings_body(api_key=None, base_url="https://other.example/v1")
    assert c.post(f"/api/v1/workspaces/{w}/models/test", json=other).status_code == 422  # no key reuse on a new address
    same = c.post(f"/api/v1/workspaces/{w}/models/test", json=settings_body(api_key=None))
    assert same.status_code == 200 and same.json()["passed"] is True
    with psycopg.connect(settings.database_url_admin) as admin:
        stored = admin.execute("select api_key from workspace_models where workspace_id = %s", (w,)).fetchone()[0]
        admin.execute("update workspace_members set role = 'pm' where workspace_id = %s", (w,))
    assert MODEL.api_key not in stored
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 403
    assert c.get(f"/api/v1/workspaces/{w}/models").json()["can_manage"] is False


@needs_db
def test_going_back_to_shared_models_deletes_the_key_and_re_embeds_with_them(world, monkeypatch):
    c, w = world.client, world.workspace
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 200
    finish_reembed(world)
    monkeypatch.setattr(embedder, "_embed_batch", lambda texts, task: [[0.2] * 768 for _ in texts])  # the shared model
    off = c.delete(f"/api/v1/workspaces/{w}/models").json()
    assert off["mode"] == "shared" and off["reembed_state"] == "running"
    assert finish_reembed(world)["reembed_state"] == "idle"
    with psycopg.connect(settings.database_url_admin) as admin:
        row = admin.execute("select api_key, embedded_with from workspace_models where workspace_id = %s", (w,)).fetchone()
    assert row == (None, "shared")


@needs_db
def test_a_re_embed_that_fails_part_way_continues_from_where_it_stopped(world):
    c, w = world.client, world.workspace
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 200
    world.endpoint.fail = 503
    failed = c.post(f"/api/v1/workspaces/{w}/models/reembed").json()
    assert failed["reembed_state"] == "failed" and "503" in failed["reembed_error"]
    assert c.get("/api/v1/search", params={"campaign_id": world.campaign, "q": "exports"}).status_code == 409
    world.endpoint.fail = None
    done = finish_reembed(world)
    assert done["reembed_state"] == "idle"
    embedded = sum(len(b["input"]) for u, b in world.endpoint.calls
                   if u.endswith("/embeddings") and b["input"] != ["Exports time out on large accounts"])  # not the connection test's
    assert embedded == done["reembed_total"]  # nothing embedded twice, nothing skipped


@needs_db
def test_an_owner_whose_endpoint_died_mid_re_embed_can_go_back_and_every_vector_is_redone(world, monkeypatch):
    c, w = world.client, world.workspace
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 200
    world.endpoint.fail = 503
    assert c.post(f"/api/v1/workspaces/{w}/models/reembed").json()["reembed_state"] == "failed"
    monkeypatch.setattr(embedder, "_embed_batch", lambda texts, task: [[0.2] * 768 for _ in texts])  # the shared model
    back = c.delete(f"/api/v1/workspaces/{w}/models")
    assert back.status_code == 200, back.text
    # Some vectors may already be the endpoint's, so all are redone even though `embedded_with` still says shared.
    assert back.json()["reembed_state"] == "running" and back.json()["reembed_total"] > 0
    assert finish_reembed(world)["reembed_state"] == "idle"


def notes(world):
    with psycopg.connect(settings.database_url_admin) as admin:
        return {r[0]: (r[1], r[2]) for r in admin.execute(
            "select dedupe_key, title, link from notifications where campaign_id = %s and kind = 'info'", (world.campaign,))}


def set_role(world, role):
    with psycopg.connect(settings.database_url_admin) as admin:
        admin.execute("update workspace_members set role = %s where workspace_id = %s", (role, world.workspace))


@needs_db
def test_any_member_moves_a_running_re_embed_along_but_only_an_owner_restarts_a_failed_one(world, monkeypatch):
    c, w = world.client, world.workspace
    monkeypatch.setattr(own_model_setup, "STEP_SECONDS", 0.01)  # one small batch a step, so it is still running after one
    monkeypatch.setattr(own_model_setup, "BATCH", 5)
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 200
    set_role(world, "viewer")  # #341: the people waiting on chat and search can keep it going
    step = c.post(f"/api/v1/workspaces/{w}/models/reembed")
    assert step.status_code == 200 and step.json()["can_manage"] is False
    assert step.json()["reembed_state"] == "running" and step.json()["reembed_done"] == 5
    world.endpoint.fail = 503
    assert c.post(f"/api/v1/workspaces/{w}/models/reembed").json()["reembed_state"] == "failed"
    world.endpoint.fail = None
    refused = c.post(f"/api/v1/workspaces/{w}/models/reembed")
    assert refused.status_code == 403 and "owner" in refused.json()["detail"]
    set_role(world, "owner")
    monkeypatch.setattr(own_model_setup, "STEP_SECONDS", 40)
    assert finish_reembed(world)["reembed_state"] == "idle"


@needs_db
def test_a_step_already_running_elsewhere_is_not_run_twice(world):
    c, w = world.client, world.workspace
    assert c.put(f"/api/v1/workspaces/{w}/models", json=settings_body()).status_code == 200
    with psycopg.connect(settings.database_url_admin) as admin:  # another browser's step holds the row
        admin.execute("update workspace_models set reembed_lease_until = now() + interval '1 minute' where workspace_id = %s", (w,))
    before = len(world.endpoint.calls)
    busy = c.post(f"/api/v1/workspaces/{w}/models/reembed").json()
    assert busy["reembed_busy"] is True and busy["reembed_done"] == 0 and len(world.endpoint.calls) == before
    with psycopg.connect(settings.database_url_admin) as admin:  # that step died: its lease lapses
        admin.execute("update workspace_models set reembed_lease_until = now() - interval '1 second' where workspace_id = %s", (w,))
    moved = c.post(f"/api/v1/workspaces/{w}/models/reembed").json()
    assert moved["reembed_busy"] is False and moved["reembed_done"] > 0
    with psycopg.connect(settings.database_url_admin) as admin:
        lease = admin.execute("select reembed_lease_until from workspace_models where workspace_id = %s", (w,)).fetchone()[0]
    assert lease is None  # released when the step ended


@needs_db
def test_the_workspace_is_told_when_its_models_change_and_when_re_reading_ends(world, monkeypatch):
    c, w = world.client, world.workspace
    monkeypatch.setattr(embedder, "_embed_batch", lambda texts, task: [[0.2] * 768 for _ in texts])  # the shared model
    version = c.put(f"/api/v1/workspaces/{w}/models", json=settings_body())
    assert version.status_code == 200
    world.endpoint.fail = 503
    c.post(f"/api/v1/workspaces/{w}/models/reembed")
    world.endpoint.fail = None
    finish_reembed(world)
    c.delete(f"/api/v1/workspaces/{w}/models")
    finish_reembed(world)
    titles = {key: title for key, (title, link) in notes(world).items()}
    assert all(link == "/settings/ai-models" for _title, link in notes(world).values())
    assert titles["models:1"] == "This workspace now uses its own AI models"
    assert titles["reembed:1:failed"] == "Re-reading sources with the new AI models stopped"
    assert titles["reembed:1:done"] == "Sources re-read with the new AI models"
    assert titles["models:2"] == "This workspace is back on the shared AI models"
    assert titles["reembed:2:done"] == "Sources re-read with the new AI models"
    assert len(titles) == 5  # once each, however many steps it took


def test_the_api_never_returns_the_key():
    from app.api.workspace_models import ModelSettingsOut

    assert "api_key" not in ModelSettingsOut.model_fields
    assert json.dumps(ModelSettingsOut(mode="own", key_hint="1234").model_dump(), default=str).count("1234") == 1
