"""The export file format and the id matching behind import. No database or network."""

from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.api.canvas_files import _read_file
from app.canvas_transfer import (FORMATS, RESOURCES, SEGMENTS, THEMES, Matcher, Notes, export_file, referenced, rewrite)
from app.models.canvas_docs import validated

T1, S1, S2, R1, R2 = (str(uuid4()) for _ in range(5))
LABELS = {THEMES: {T1: "Bank matching"}, SEGMENTS: {S1: "Enterprise", S2: "Free"}, RESOURCES: {R1: "Interview A", R2: "Interview B"}}


def node(i, kind, config, x=0):
    return {"id": i, "type": kind, "position": {"x": x, "y": 0}, "config": config}


def workflow():
    return validated("workflow", {"v": 1, "nodes": [
        node("src", "source", {"mode": "pick", "resource_ids": [R1, R2], "segment_ids": [S1]}),
        node("flt", "filter", {"segment_ids": [S2], "theme_ids": [T1]}, 300),
        node("cht", "chart", {"spec": {"type": "bar", "x": "theme", "resources": [R1]}}, 600),
        node("fc", "forecast", {"theme_id": T1, "segment_id": S1}, 900),
        node("wi", "whatif", {"segment_weights": {S1: 3.0, S2: 1.0}, "extra_insights": [{"theme_id": T1, "segment_id": S2, "count": 4}]}, 1200),
    ], "edges": [{"id": "e1", "source": "src", "target": "flt"}]})


def matcher(target, labels=LABELS):
    return Matcher(labels, target)


def test_every_id_the_document_names_is_found():
    found = referenced("workflow", workflow())
    assert found[THEMES] == {T1}
    assert found[SEGMENTS] == {S1, S2}
    assert found[RESOURCES] == {R1, R2}


def test_the_file_carries_a_label_for_each_id_it_names_and_nothing_else():
    file = export_file("workflow", "Flow", workflow(), {**LABELS, THEMES: {T1: "Bank matching", str(uuid4()): "Unused"}}, "2026-11-02T00:00:00Z")
    assert (file["format"], file["format_version"], file["name"]) == (FORMATS["workflow"], 1, "Flow")
    assert file["refs"][THEMES] == {T1: "Bank matching"}
    assert file["refs"][RESOURCES] == {R1: "Interview A", R2: "Interview B"}


def test_ids_are_found_in_another_campaign_by_label_ignoring_case_and_spacing():
    nt, ns1, ns2, nr1, nr2 = (str(uuid4()) for _ in range(5))
    target = {THEMES: {nt: "  bank   MATCHING "}, SEGMENTS: {ns1: "enterprise", ns2: "FREE"}, RESOURCES: {nr1: "interview a", nr2: "Interview B"}}
    notes = Notes()
    out = rewrite("workflow", workflow(), matcher(target), notes)
    by_id = {n["id"]: n["config"] for n in out["nodes"]}
    assert by_id["src"]["resource_ids"] == [nr1, nr2] and by_id["src"]["segment_ids"] == [ns1] and by_id["src"]["mode"] == "pick"
    assert by_id["flt"] == {**by_id["flt"], "segment_ids": [ns2], "theme_ids": [nt]}
    assert by_id["cht"]["spec"]["resources"] == [nr1]
    assert (by_id["fc"]["theme_id"], by_id["fc"]["segment_id"]) == (nt, ns1)
    assert by_id["wi"]["segment_weights"] == {ns1: 3.0, ns2: 1.0}
    assert by_id["wi"]["extra_insights"][0]["theme_id"] == nt and by_id["wi"]["extra_insights"][0]["segment_id"] == ns2
    assert notes.messages() == []
    validated("workflow", out)  # still a document that can be saved


def test_what_is_not_there_is_left_out_and_said_so():
    nt, ns1, nr1 = (str(uuid4()) for _ in range(3))
    target = {THEMES: {nt: "Bank matching"}, SEGMENTS: {ns1: "Enterprise"}, RESOURCES: {nr1: "Interview A"}}  # no Free, no Interview B
    notes = Notes()
    out = rewrite("workflow", workflow(), matcher(target), notes)
    by_id = {n["id"]: n["config"] for n in out["nodes"]}
    assert by_id["src"]["resource_ids"] == [nr1]
    assert by_id["flt"]["segment_ids"] == []
    assert by_id["wi"]["segment_weights"] == {ns1: 3.0}
    assert by_id["wi"]["extra_insights"][0]["segment_id"] is None
    said = notes.messages()
    assert "Source node: 1 source not found in this campaign" in said
    assert "Filter node: 1 segment not found in this campaign" in said
    assert "What-if node: 2 segments not found in this campaign" in said  # a weight, and the segment of an added insight
    validated("workflow", out)


def test_a_source_node_that_loses_every_picked_source_reads_all_of_them_and_says_so():
    nt = str(uuid4())
    notes = Notes()
    out = rewrite("workflow", workflow(), matcher({THEMES: {nt: "Bank matching"}, SEGMENTS: {}, RESOURCES: {}}), notes)
    source = next(n for n in out["nodes"] if n["id"] == "src")["config"]
    assert (source["mode"], source["resource_ids"]) == ("all", [])
    assert any("now reads all approved sources" in m for m in notes.messages())


def test_an_added_insight_is_dropped_when_its_theme_is_missing():
    out = rewrite("workflow", workflow(), matcher({THEMES: {}, SEGMENTS: {}, RESOURCES: {}}), Notes())
    assert next(n for n in out["nodes"] if n["id"] == "wi")["config"]["extra_insights"] == []
    assert next(n for n in out["nodes"] if n["id"] == "fc")["config"]["theme_id"] is None


def test_dashboard_tiles_are_matched_too_and_named_in_the_notes():
    board = validated("dashboard", {"v": 1, "page": {}, "tiles": [
        {"id": "a", "kind": "chart", "title": "Sentiment", "spec": {"type": "bar", "x": "theme", "resources": [R1]}, "layout": {"x": 0, "y": 0, "w": 6, "h": 4}},
        {"id": "b", "kind": "forecast", "forecast": {"theme_id": T1, "segment_id": S1}, "layout": {"x": 6, "y": 0, "w": 6, "h": 4}},
    ]})
    nt = str(uuid4())
    notes = Notes()
    out = rewrite("dashboard", board, matcher({THEMES: {nt: "Bank matching"}, SEGMENTS: {}, RESOURCES: {}}), notes)
    assert out["tiles"][0]["spec"]["resources"] == []
    assert (out["tiles"][1]["forecast"]["theme_id"], out["tiles"][1]["forecast"]["segment_id"]) == (nt, None)
    assert "Tile “Sentiment”: 1 source not found in this campaign" in notes.messages()
    assert "Forecast tile: 1 segment not found in this campaign" in notes.messages()
    validated("dashboard", out)


def test_an_id_that_already_means_the_same_thing_is_kept():
    out = rewrite("workflow", workflow(), matcher(LABELS), Notes())  # the same campaign
    assert out == workflow()


def test_two_things_with_one_title_get_two_different_matches_and_the_answer_is_stable():
    a, b, x, y = (str(uuid4()) for _ in range(4))
    m = Matcher({RESOURCES: {a: "Call", b: "Call"}}, {RESOURCES: {x: "Call", y: "call"}})
    assert (m(RESOURCES, a), m(RESOURCES, b), m(RESOURCES, a)) == (x, y, x)
    assert (m.matched, m.total) == (2, 2)


def test_an_id_with_no_label_in_the_file_cannot_be_matched():
    m = Matcher({}, {RESOURCES: {str(uuid4()): "Call"}})
    assert m(RESOURCES, str(uuid4())) is None
    assert (m.matched, m.total) == (0, 1)


def good(**changes):
    return {"format": FORMATS["workflow"], "format_version": 1, "name": "Flow", "doc": workflow(), "refs": {THEMES: {T1: "Bank matching"}}, **changes}


def test_a_good_file_is_read():
    kind, doc, refs = _read_file(good())
    assert kind == "workflow" and doc == workflow() and refs[THEMES] == {T1: "Bank matching"} and refs[SEGMENTS] == {}


@pytest.mark.parametrize("changes, text", [
    ({"format": "something.else"}, "not a Synapsed"),
    ({"format_version": 2}, "newer version"),
    ({"format_version": "1"}, "does not say"),
    ({"doc": "nope"}, "no document"),
])
def test_a_file_that_cannot_be_read_says_why(changes, text):
    with pytest.raises(HTTPException) as caught:
        _read_file(good(**changes))
    assert caught.value.status_code == 422 and text in caught.value.detail


def test_a_file_over_the_limit_is_refused():
    with pytest.raises(HTTPException) as caught:
        _read_file(good(padding="x" * 300_000))
    assert caught.value.status_code == 422 and "too large" in caught.value.detail
