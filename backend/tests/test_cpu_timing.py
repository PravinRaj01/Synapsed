"""The CPU time of each request: a Server-Timing header and one log line with the route template."""

import logging
import re

import pytest
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient

from app.core.cpu_timing import CpuTiming, logger


@pytest.fixture
def lines():
    seen: list[str] = []

    class Keep(logging.Handler):
        def emit(self, record):
            seen.append(record.getMessage())

    handler = Keep()
    logger.addHandler(handler)
    yield seen
    logger.removeHandler(handler)


@pytest.fixture
def client():
    app = FastAPI()
    app.add_middleware(CpuTiming)

    @app.get("/items/{item_id}")
    def item(item_id: str):
        return {"id": item_id, "sum": sum(range(200_000))}

    @app.get("/stream")
    def stream():
        return StreamingResponse(iter(["a", "b"]), media_type="text/plain")

    return TestClient(app)


def test_the_header_carries_cpu_and_total_time(client):
    response = client.get("/items/42")
    assert response.status_code == 200
    assert re.fullmatch(r"cpu;dur=\d+(\.\d)?, total;dur=\d+(\.\d)?", response.headers["server-timing"])


def test_one_log_line_names_the_route_not_the_id(client, lines):
    client.get("/items/42")
    client.get("/missing")
    assert len(lines) == 2
    assert re.fullmatch(r"cpu GET /items/\{item_id\} 200 cpu_ms=\d+(\.\d)? wall_ms=\d+(\.\d)?", lines[0])
    assert lines[1].startswith("cpu GET /missing 404 ")


def test_a_streamed_response_is_logged_once_when_it_ends(client, lines):
    response = client.get("/stream")
    assert response.text == "ab" and "server-timing" in response.headers
    assert len(lines) == 1 and lines[0].startswith("cpu GET /stream 200 ")


def test_starting_the_api_does_not_load_langgraph():
    """It costs about 0.7 s of CPU on every start; it loads with the first analysis run or diagram instead."""
    import subprocess
    import sys

    code = "import sys, app.main; print('langgraph' in sys.modules)"
    assert subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True).stdout.strip() == "False"
