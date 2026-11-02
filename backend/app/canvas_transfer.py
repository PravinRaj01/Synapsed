"""Moving a canvas between campaigns: the file format, and rewriting the ids that only make sense in one campaign.

A saved workflow or dashboard names themes, segments and sources by id. Those ids mean nothing in another campaign, so
an exported file also carries a label for each one (`refs`), and an import finds the same label in the target campaign.
What it cannot find is left out, and the import says so instead of changing the canvas quietly.

Everything here works on a document that already passed app.models.canvas_docs.validated, so ids are strings and the
shape is known.
"""

import copy
from collections import defaultdict
from collections.abc import Callable
from typing import Any

FORMATS = {"workflow": "synapsed.workflow", "dashboard": "synapsed.dashboard"}
KIND_OF_FORMAT = {v: k for k, v in FORMATS.items()}
EXTENSIONS = {"workflow": ".synfl", "dashboard": ".synds"}
FORMAT_VERSION = 1
MAX_FILE_BYTES = 256 * 1024

THEMES, SEGMENTS, RESOURCES = "themes", "segments", "resources"
NOUNS = {THEMES: ("theme", "themes"), SEGMENTS: ("segment", "segments"), RESOURCES: ("source", "sources")}
NODE_NAMES = {"source": "Source", "filter": "Filter", "analyse": "Analyse", "themes": "Themes", "chart": "Chart",
              "roadmap": "Roadmap", "forecast": "Forecast", "whatif": "What-if"}

# What a reference looks like to the walker: given a kind and an old id, return the id to use, or None if there is none.
Resolve = Callable[[str, str], str | None]


def tidy_label(label: str) -> str:
    return " ".join(str(label).split()).casefold()


class Notes:
    """What an import left out or changed, counted per owner (a node or a tile) so the message stays short."""

    def __init__(self) -> None:
        self.lost: dict[tuple[str, str], int] = defaultdict(int)
        self.changed: list[str] = []

    def lose(self, owner: str, ref_kind: str, count: int = 1) -> None:
        if count:
            self.lost[(owner, ref_kind)] += count

    def messages(self) -> list[str]:
        out = []
        for (owner, ref_kind), n in self.lost.items():
            one, many = NOUNS[ref_kind]
            out.append(f"{owner}: {n} {one if n == 1 else many} not found in this campaign")
        return out + self.changed


def _list(ids: list[str], ref_kind: str, resolve: Resolve, owner: str, notes: Notes) -> list[str]:
    kept = []
    for old in ids:
        new = resolve(ref_kind, old)
        if new is None:
            notes.lose(owner, ref_kind)
        else:
            kept.append(new)
    return kept


def _one(old: str | None, ref_kind: str, resolve: Resolve, owner: str, notes: Notes) -> str | None:
    if old is None:
        return None
    new = resolve(ref_kind, old)
    if new is None:
        notes.lose(owner, ref_kind)
    return new


def _spec(spec: dict | None, resolve: Resolve, owner: str, notes: Notes) -> None:
    if spec and spec.get("resources"):
        spec["resources"] = _list(spec["resources"], RESOURCES, resolve, owner, notes)


def _forecast(cfg: dict, resolve: Resolve, owner: str, notes: Notes) -> None:
    cfg["theme_id"] = _one(cfg.get("theme_id"), THEMES, resolve, owner, notes)
    cfg["segment_id"] = _one(cfg.get("segment_id"), SEGMENTS, resolve, owner, notes)
    if cfg.get("resource_ids"):
        cfg["resource_ids"] = _list(cfg["resource_ids"], RESOURCES, resolve, owner, notes)


def _whatif(cfg: dict, resolve: Resolve, owner: str, notes: Notes) -> None:
    weights = {}
    for old, weight in (cfg.get("segment_weights") or {}).items():
        new = resolve(SEGMENTS, old)
        if new is None:
            notes.lose(owner, SEGMENTS)
        else:
            weights[new] = weight
    cfg["segment_weights"] = weights
    extra = []
    for item in cfg.get("extra_insights") or []:
        theme = resolve(THEMES, item["theme_id"])
        if theme is None:  # an added insight needs its theme
            notes.lose(owner, THEMES)
            continue
        item["theme_id"] = theme
        item["segment_id"] = _one(item.get("segment_id"), SEGMENTS, resolve, owner, notes)
        extra.append(item)
    cfg["extra_insights"] = extra
    if cfg.get("resource_ids"):
        cfg["resource_ids"] = _list(cfg["resource_ids"], RESOURCES, resolve, owner, notes)


def _node(node: dict, resolve: Resolve, notes: Notes) -> None:
    kind, cfg = node["type"], node.get("config") or {}
    owner = f"{NODE_NAMES[kind]} node"
    if kind == "source":
        had = list(cfg.get("resource_ids") or [])
        cfg["resource_ids"] = _list(had, RESOURCES, resolve, owner, notes)
        cfg["segment_ids"] = _list(cfg.get("segment_ids") or [], SEGMENTS, resolve, owner, notes)
        if cfg.get("mode") == "pick" and had and not cfg["resource_ids"]:
            cfg["mode"] = "all"
            notes.changed.append(f"{owner}: none of the picked sources are here, so it now reads all approved sources")
    elif kind == "filter":
        cfg["segment_ids"] = _list(cfg.get("segment_ids") or [], SEGMENTS, resolve, owner, notes)
        cfg["theme_ids"] = _list(cfg.get("theme_ids") or [], THEMES, resolve, owner, notes)
    elif kind == "chart":
        _spec(cfg.get("spec"), resolve, owner, notes)
    elif kind == "forecast":
        _forecast(cfg, resolve, owner, notes)
    elif kind == "whatif":
        _whatif(cfg, resolve, owner, notes)
    node["config"] = cfg


def _tile(tile: dict, resolve: Resolve, notes: Notes) -> None:
    owner = f"Tile “{tile['title']}”" if tile.get("title") else f"{tile['kind'].capitalize()} tile"
    if tile["kind"] == "chart":
        _spec(tile.get("spec"), resolve, owner, notes)
    elif tile["kind"] == "forecast" and tile.get("forecast"):
        _forecast(tile["forecast"], resolve, owner, notes)


def rewrite(kind: str, doc: dict, resolve: Resolve, notes: Notes | None = None) -> dict:
    """A copy of the document with every theme, segment and source id passed through `resolve`."""
    notes = notes or Notes()
    out = copy.deepcopy(doc)
    if kind == "workflow":
        for node in out.get("nodes", []):
            _node(node, resolve, notes)
    else:
        for tile in out.get("tiles", []):
            _tile(tile, resolve, notes)
    return out


def referenced(kind: str, doc: dict) -> dict[str, set[str]]:
    """Every id the document names, by kind (themes, segments, resources)."""
    found: dict[str, set[str]] = {THEMES: set(), SEGMENTS: set(), RESOURCES: set()}

    def collect(ref_kind: str, old: str) -> str:
        found[ref_kind].add(old)
        return old

    rewrite(kind, doc, collect)
    return found


def export_file(kind: str, name: str, doc: dict, labels: dict[str, dict[str, str]], exported_at: str) -> dict[str, Any]:
    """The file's contents. `labels` maps each kind to {id: label} for the campaign the document came from."""
    named = referenced(kind, doc)
    refs = {k: {i: labels.get(k, {}).get(i, "") for i in sorted(ids) if labels.get(k, {}).get(i)} for k, ids in named.items()}
    return {"format": FORMATS[kind], "format_version": FORMAT_VERSION, "app": "Synapsed", "exported_at": exported_at,
            "name": name, "doc": doc, "refs": refs}


class Matcher:
    """Finds, in the target campaign, the id whose label equals the file's label for an old id (ignoring case and spacing)."""

    def __init__(self, file_refs: dict[str, dict[str, str]], target: dict[str, dict[str, str]]) -> None:
        self.file_refs = file_refs
        self.target = target
        self.free: dict[str, dict[str, list[str]]] = {}
        for ref_kind, by_id in target.items():
            queue: dict[str, list[str]] = defaultdict(list)
            for ident, label in by_id.items():
                queue[tidy_label(label)].append(ident)
            self.free[ref_kind] = queue
        self.cache: dict[tuple[str, str], str | None] = {}

    def __call__(self, ref_kind: str, old: str) -> str | None:
        key = (ref_kind, old)
        if key not in self.cache:
            label = tidy_label((self.file_refs.get(ref_kind) or {}).get(old, ""))
            here = self.target.get(ref_kind, {}).get(old)
            candidates = self.free.get(ref_kind, {}).get(label) if label else None
            if here is not None and label and tidy_label(here) == label:
                self.cache[key] = old  # the same campaign, or the same thing under the same id: keep it
            else:
                # Two sources can share a title; each old id takes the next free one, and the same old id always gets the same answer.
                self.cache[key] = candidates.pop(0) if candidates else None
        return self.cache[key]

    @property
    def matched(self) -> int:
        return sum(1 for v in self.cache.values() if v is not None)

    @property
    def total(self) -> int:
        return len(self.cache)
