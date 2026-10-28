import copy
from uuid import uuid4

import pytest

from app.models.canvas_docs import BadDocument, validated

pos = lambda x=0, y=0: {"x": x, "y": y}  # noqa: E731
node = lambda id, type, config=None, **extra: {"id": id, "type": type, "position": pos(), **({"config": config} if config is not None else {}), **extra}  # noqa: E731
edge = lambda id, source, target: {"id": id, "source": source, "target": target}  # noqa: E731

WORKFLOW = {
    "v": 1,
    "nodes": [node("s", "source", {"mode": "all"}), node("a", "analyse", {"agent_max_steps": 0}), node("t", "themes", {"limit": 5}), node("c", "chart", {"spec": {"x": "theme"}})],
    "edges": [edge("e1", "s", "a"), edge("e2", "a", "t"), edge("e3", "a", "c")],
}
DASHBOARD = {
    "v": 1,
    "page": {"filters": [{"field": "sentiment", "values": ["Negative"]}], "since": "2026-10-01"},
    "tiles": [
        {"id": "m", "kind": "matrix", "layout": {"x": 0, "y": 0, "w": 12, "h": 8}},
        {"id": "c", "kind": "chart", "title": "Themes", "spec": {"x": "theme"}, "layout": {"x": 0, "y": 8, "w": 6, "h": 6}},
    ],
}


def changed(base, edit):
    doc = copy.deepcopy(base)
    edit(doc)
    return doc


def test_a_sensible_workflow_and_dashboard_are_accepted_and_come_back_ready_to_store():
    flow = validated("workflow", WORKFLOW)
    assert [n["id"] for n in flow["nodes"]] == ["s", "a", "t", "c"]
    assert flow["nodes"][1]["config"]["roadmap"] is True and flow["nodes"][2]["config"]["measure"] == "impact"  # defaults are filled in
    board = validated("dashboard", DASHBOARD)
    assert board["page"]["since"] == "2026-10-01" and board["page"]["filters"][0]["values"] == ["negative"]  # JSON-ready, tidied
    assert board["tiles"][1]["spec"]["limit"] == 12


def test_empty_documents_are_fine():
    assert validated("workflow", {"v": 1})["nodes"] == []
    assert validated("dashboard", {})["tiles"] == [] and validated("dashboard", {})["page"]["filters"] == []


def test_uuids_become_text():
    rid = uuid4()
    flow = validated("workflow", {"nodes": [node("s", "source", {"mode": "pick", "resource_ids": [str(rid)]})]})
    assert flow["nodes"][0]["config"]["resource_ids"] == [str(rid)]


@pytest.mark.parametrize("name,doc,message", [
    ("unknown node type", changed(WORKFLOW, lambda d: d["nodes"].append(node("x", "shell", {}))), "nodes"),
    ("extra field on a node", changed(WORKFLOW, lambda d: d["nodes"][0].update(script="rm -rf")), "script"),
    ("extra field in a config", changed(WORKFLOW, lambda d: d["nodes"][2]["config"].update(sql="drop")), "sql"),
    ("extra top-level field", changed(WORKFLOW, lambda d: d.update(note="x")), "note"),
    ("a loop", changed(WORKFLOW, lambda d: d["edges"].append(edge("e4", "c", "a"))), "each node takes one input"),
    ("a longer loop", {"nodes": [node("a", "filter", {}), node("b", "filter", {})], "edges": [edge("e1", "a", "b"), edge("e2", "b", "a")]}, "loop"),
    ("a node feeding itself", {"nodes": [node("a", "filter", {})], "edges": [edge("e1", "a", "a")]}, "feed itself"),
    ("a connection to a missing node", changed(WORKFLOW, lambda d: d["edges"].append(edge("e4", "a", "ghost"))), "does not exist"),
    ("a source with an input", changed(WORKFLOW, lambda d: d["edges"].append(edge("e4", "t", "s"))), "takes no input"),
    ("two inputs into one node", changed(WORKFLOW, lambda d: d["edges"].append(edge("e4", "s", "t"))), "one input"),
    ("duplicate node ids", changed(WORKFLOW, lambda d: d["nodes"].append(node("s", "filter", {}))), "node id"),
    ("duplicate edge ids", changed(WORKFLOW, lambda d: d["edges"].append(edge("e1", "s", "c"))), "edge id"),
    ("an id with a space", changed(WORKFLOW, lambda d: d["nodes"][0].update(id="has space")), "id"),
    ("an id that is too long", changed(WORKFLOW, lambda d: d["nodes"][0].update(id="x" * 41)), "id"),
    ("a position far away", changed(WORKFLOW, lambda d: d["nodes"][0].update(position=pos(1e6, 0))), "position"),
    ("a node too small", changed(WORKFLOW, lambda d: d["nodes"][0].update(size={"w": 10, "h": 10})), "size"),
    ("too many nodes", {"nodes": [node(f"n{i}", "filter", {}) for i in range(41)]}, "nodes"),
    ("too many connections", {"nodes": [node(f"n{i}", "filter", {}) for i in range(40)], "edges": [edge(f"e{i}", "n0", "n1") for i in range(81)]}, "edges"),
    ("a chart without a spec", changed(WORKFLOW, lambda d: d["nodes"][3].update(config={})), "spec"),
    ("analysis settings out of bounds", changed(WORKFLOW, lambda d: d["nodes"][1].update(config={"join_similarity": 0.5})), "join_similarity"),
    ("a forecast too far ahead", {"nodes": [node("f", "forecast", {"horizon_weeks": 500})]}, "horizon_weeks"),
    ("a what-if weight of zero", {"nodes": [node("w", "whatif", {"segment_weights": {str(uuid4()): 0}})]}, "weights"),
    ("a roadmap horizon listed twice", {"nodes": [node("r", "roadmap", {"horizons": ["now", "now"]})]}, "horizon"),
    ("a roadmap with no horizon", {"nodes": [node("r", "roadmap", {"horizons": []})]}, "horizons"),
    ("themes limit too high", {"nodes": [node("t", "themes", {"limit": 31})]}, "limit"),
    ("filter dates the wrong way round", {"nodes": [node("f", "filter", {"since": "2026-10-20", "until": "2026-10-01"})]}, "since"),
    ("a bad severity", {"nodes": [node("f", "filter", {"severities": [6]})]}, "severities"),
    ("a future version", {"v": 2}, "v"),
])
def test_a_workflow_that_could_not_run_or_carries_anything_odd_is_refused(name, doc, message):
    with pytest.raises(BadDocument) as why:
        validated("workflow", doc)
    assert message in str(why.value), (name, str(why.value))


@pytest.mark.parametrize("name,edit,message", [
    ("a tile past the right edge", lambda d: d["tiles"][1]["layout"].update(x=8, w=6), "12-column"),
    ("a tile with no height", lambda d: d["tiles"][1]["layout"].update(h=0), "layout"),
    ("duplicate tile ids", lambda d: d["tiles"][1].update(id="m"), "tile id"),
    ("a chart tile with no spec", lambda d: d["tiles"][1].pop("spec"), "needs a spec"),
    ("a matrix tile with a spec", lambda d: d["tiles"][0].update(spec={"x": "theme"}), "no spec"),
    ("a forecast tile without settings", lambda d: d["tiles"].append({"id": "f", "kind": "forecast", "layout": {"x": 0, "y": 20, "w": 6, "h": 6}}), "forecast settings"),
    ("a forecast tile with a spec", lambda d: d["tiles"].append({"id": "f", "kind": "forecast", "spec": {"x": "theme"}, "forecast": {}, "layout": {"x": 0, "y": 20, "w": 6, "h": 6}}), "no spec"),
    ("a chart tile with forecast settings", lambda d: d["tiles"][1].update(forecast={"metric": "insights"}), "no forecast settings"),
    ("a forecast too far ahead", lambda d: d["tiles"].append({"id": "f", "kind": "forecast", "forecast": {"horizon_weeks": 500}, "layout": {"x": 0, "y": 20, "w": 6, "h": 6}}), "horizon_weeks"),
    ("an unknown forecast setting", lambda d: d["tiles"].append({"id": "f", "kind": "forecast", "forecast": {"sql": "1=1"}, "layout": {"x": 0, "y": 20, "w": 6, "h": 6}}), "sql"),
    ("an unknown tile kind", lambda d: d["tiles"][0].update(kind="iframe"), "kind"),
    ("too many tiles", lambda d: d.update(tiles=[{"id": f"t{i}", "kind": "chart", "spec": {"x": "theme"}, "layout": {"x": 0, "y": i, "w": 4, "h": 4}} for i in range(25)]), "tiles"),
    ("the same page filter twice", lambda d: d["page"]["filters"].append({"field": "sentiment", "values": ["neutral"]}), "once"),
    ("page dates the wrong way round", lambda d: d["page"].update(until="2026-01-01"), "since"),
    ("an invalid chart spec", lambda d: d["tiles"][1]["spec"].update(x="password"), "spec"),
    ("a script in the title", lambda d: d["tiles"][1].update(title="x" * 121), "title"),
    ("an unknown page field", lambda d: d["page"].update(sql="1=1"), "sql"),
])
def test_a_dashboard_that_does_not_fit_the_grid_or_carries_anything_odd_is_refused(name, edit, message):
    with pytest.raises(BadDocument) as why:
        validated("dashboard", changed(DASHBOARD, edit))
    assert message in str(why.value), (name, str(why.value))


def test_a_document_over_the_size_limit_is_refused_even_when_every_part_is_in_bounds():
    big = {"nodes": [node(f"s{i}", "source", {"mode": "pick", "resource_ids": [str(uuid4()) for _ in range(200)]}) for i in range(40)]}
    with pytest.raises(BadDocument, match="too large"):
        validated("workflow", big)


def test_the_first_problem_is_reported_with_where_it_is():
    with pytest.raises(BadDocument) as why:
        validated("workflow", {"nodes": [node("a", "themes", {"limit": 99})]})
    assert str(why.value).startswith("nodes.0.themes.config.limit")


def test_a_forecast_tile_is_stored_with_its_defaults_and_no_written_summary():
    doc = changed(DASHBOARD, lambda d: d["tiles"].append({"id": "f", "kind": "forecast", "forecast": {"metric": "impact", "horizon_weeks": 8}, "layout": {"x": 0, "y": 20, "w": 6, "h": 6}}))
    stored = validated("dashboard", doc)["tiles"][-1]
    assert stored["forecast"] == {"metric": "impact", "theme_id": None, "segment_id": None, "horizon_weeks": 8, "narrative": False, "resource_ids": []}
    assert stored["spec"] is None
