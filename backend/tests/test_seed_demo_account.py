import csv
import hashlib
import importlib.util
import unicodedata
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "seed_demo_account.py"
spec = importlib.util.spec_from_file_location("seed_demo_account", SCRIPT)
seed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seed)


def test_the_password_hash_is_the_format_the_auth_service_checks():
    stored = seed.hash_password("a fine passw0rd ✓")
    salt, key = stored.split(":")
    assert len(bytes.fromhex(salt)) == 16 and len(bytes.fromhex(key)) == 64
    expect = hashlib.scrypt(unicodedata.normalize("NFKC", "a fine passw0rd ✓").encode(), salt=salt.encode(), n=16384, r=16, p=1, dklen=64, maxmem=128 * 1024 * 1024)
    assert key == expect.hex()
    assert seed.hash_password("a fine passw0rd ✓") != stored  # a new salt each time


def test_it_reads_the_analysis_stream():
    lines = [
        "event: run", 'data: {"run_id": "r1"}', "",
        ": keep-alive", "",
        "event: trace", 'data: {"node": "extract"}', "",
        "event: summary", 'data: {"remaining": 0, "failed": 0}', "",
    ]
    assert seed.parse_sse(lines) == [("run", {"run_id": "r1"}), ("trace", {"node": "extract"}), ("summary", {"remaining": 0, "failed": 0})]
    assert seed.parse_sse(["data: {}", "event: x"]) == []  # data with no event name, and a name with no data, are ignored


def test_the_plan_matches_the_sample_pack():
    names = {s["name"] for s in seed.SEGMENTS}
    for item in seed.FILES:
        path = seed.SAMPLES / item["file"]
        assert path.exists(), item["file"]
        if item.get("segment"):
            assert item["segment"] in names
        if item.get("segment_column"):
            with path.open(encoding="utf-8", newline="") as handle:
                rows = list(csv.DictReader(handle))
            assert item["text_column"] in rows[0] and item["segment_column"] in rows[0]
            assert {row[item["segment_column"]] for row in rows} <= names  # every row lands in a real customer group


def test_exactly_one_source_is_left_waiting_for_approval():
    waiting = [item["file"] for item in seed.FILES if item.get("leave_staged")]
    assert waiting == ["orbit-temu-bual-bahasa-melayu.txt"]


def test_the_two_campaigns_are_different_and_the_account_is_not_a_real_address():
    assert seed.WORKED_ON["name"] != seed.EMPTY["name"]
    assert seed.DEFAULT_EMAIL.endswith("@example.com")  # nothing can ever be mailed to it


@pytest.mark.parametrize("field", ["name", "company", "industry", "domain", "target_audience", "owner_role"])
def test_the_workspace_has_the_product_context_the_prd_writer_reads(field):
    assert seed.WORKSPACE[field]
