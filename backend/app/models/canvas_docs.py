"""The documents saved on a canvas: a Laboratory workflow or an Insights dashboard.

Everything is bounded and closed (unknown fields are refused), so a saved document can never carry code, grow without
limit, or describe a workflow that cannot run (a cycle, a node fed from nowhere). The front end checks the same rules
as you draw; these are the ones that cannot be skipped.
"""

import json
from datetime import date
from typing import Annotated, Literal, Union
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from ai_pipeline.analysis.options import AnalysisOptions
from ai_pipeline.charts import MAX_FILTERS, ChartFilter, ChartSpec
from app.api.scenario import ForecastRequest, ScenarioRequest

MAX_DOC_BYTES = 128 * 1024
MAX_TILES = 24
MAX_NODES = 40
MAX_EDGES = 80
GRID_COLUMNS = 12

Id = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")]
Short = Annotated[str, Field(min_length=1, max_length=30)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _unique(values: list, what: str) -> None:
    if len(values) != len(set(values)):
        raise ValueError(f"each {what} can appear once")


# ---------------------------------------------------------------- dashboard

class TileLayout(Strict):
    x: int = Field(ge=0, le=GRID_COLUMNS - 1)
    y: int = Field(ge=0, le=500)
    w: int = Field(ge=1, le=GRID_COLUMNS)
    h: int = Field(ge=2, le=16)

    @model_validator(mode="after")
    def inside_the_grid(self) -> "TileLayout":
        if self.x + self.w > GRID_COLUMNS:
            raise ValueError(f"a tile must fit in the {GRID_COLUMNS}-column grid")
        return self


class ForecastTileConfig(ForecastRequest):
    """A forecast on the dashboard: the settings the forecast already takes. The written summary stays off unless asked for."""

    model_config = ConfigDict(extra="forbid")
    narrative: bool = False


class DashboardTile(Strict):
    id: Id
    kind: Literal["chart", "matrix", "forecast"]
    title: str | None = Field(None, max_length=120)
    prompt: str | None = Field(None, max_length=400)  # what was asked for, when the chart came from a request
    spec: ChartSpec | None = None
    forecast: ForecastTileConfig | None = None
    layout: TileLayout

    @model_validator(mode="after")
    def content_goes_with_its_kind(self) -> "DashboardTile":
        if self.kind == "chart" and self.spec is None:
            raise ValueError("a chart tile needs a spec")
        if self.kind != "chart" and self.spec is not None:
            raise ValueError(f"the {self.kind} tile has no spec")
        if self.kind == "forecast" and self.forecast is None:
            raise ValueError("a forecast tile needs its forecast settings")
        if self.kind != "forecast" and self.forecast is not None:
            raise ValueError(f"the {self.kind} tile has no forecast settings")
        return self


class PageScope(Strict):
    """Filters applied to every chart on the page."""

    filters: list[ChartFilter] = Field(default_factory=list, max_length=MAX_FILTERS)
    since: date | None = None
    until: date | None = None

    @model_validator(mode="after")
    def consistent(self) -> "PageScope":
        _unique([f.field for f in self.filters], "filter field")
        if self.since and self.until and self.since > self.until:
            raise ValueError("since must not be after until")
        return self


class DashboardDoc(Strict):
    v: Literal[1] = 1
    page: PageScope = Field(default_factory=PageScope)
    tiles: list[DashboardTile] = Field(default_factory=list, max_length=MAX_TILES)

    @model_validator(mode="after")
    def unique_tiles(self) -> "DashboardDoc":
        _unique([t.id for t in self.tiles], "tile id")
        return self


# ---------------------------------------------------------------- workflow

class Position(Strict):
    x: float = Field(ge=-100_000, le=100_000)
    y: float = Field(ge=-100_000, le=100_000)


class Size(Strict):
    w: float = Field(ge=120, le=1600)
    h: float = Field(ge=80, le=1600)


class SourceConfig(Strict):
    mode: Literal["all", "pick", "filter"] = "all"
    resource_ids: list[UUID] = Field(default_factory=list, max_length=200)
    segment_ids: list[UUID] = Field(default_factory=list, max_length=20)
    source_types: list[Short] = Field(default_factory=list, max_length=8)
    languages: list[Annotated[str, Field(min_length=1, max_length=10)]] = Field(default_factory=list, max_length=8)


class FilterConfig(Strict):
    segment_ids: list[UUID] = Field(default_factory=list, max_length=20)
    source_types: list[Short] = Field(default_factory=list, max_length=8)
    languages: list[Annotated[str, Field(min_length=1, max_length=10)]] = Field(default_factory=list, max_length=8)
    sentiments: list[Literal["positive", "neutral", "negative"]] = Field(default_factory=list, max_length=3)
    kinds: list[Literal["pain_point", "feature_request"]] = Field(default_factory=list, max_length=2)
    severities: list[Annotated[int, Field(ge=1, le=5)]] = Field(default_factory=list, max_length=5)
    theme_ids: list[UUID] = Field(default_factory=list, max_length=30)
    since: date | None = None
    until: date | None = None

    @model_validator(mode="after")
    def ordered_dates(self) -> "FilterConfig":
        if self.since and self.until and self.since > self.until:
            raise ValueError("since must not be after until")
        return self


class ThemesConfig(Strict):
    limit: int = Field(8, ge=1, le=30)
    measure: Literal["impact", "insights"] = "impact"


class ChartConfig(Strict):
    spec: ChartSpec


class RoadmapConfig(Strict):
    horizons: list[Literal["now", "next", "later"]] = Field(default_factory=lambda: ["now", "next", "later"], min_length=1, max_length=3)
    limit: int = Field(10, ge=1, le=50)

    @field_validator("horizons")
    @classmethod
    def once_each(cls, horizons: list[str]) -> list[str]:
        _unique(horizons, "horizon")
        return horizons


class ForecastConfig(ForecastRequest):
    """The forecast request, without the written summary unless asked for (it spends a model call)."""

    model_config = ConfigDict(extra="forbid")
    narrative: bool = False
    resource_ids: list[UUID] = Field(default_factory=list, max_length=0)  # the run supplies the selection; a saved node never holds one


class WhatIfConfig(ScenarioRequest):
    model_config = ConfigDict(extra="forbid")
    narrative: bool = False
    resource_ids: list[UUID] = Field(default_factory=list, max_length=0)  # as for a forecast node


class _Node(Strict):
    id: Id
    position: Position
    size: Size | None = None


class SourceNode(_Node):
    type: Literal["source"]
    config: SourceConfig = Field(default_factory=SourceConfig)


class FilterNode(_Node):
    type: Literal["filter"]
    config: FilterConfig = Field(default_factory=FilterConfig)


class AnalyseNode(_Node):
    type: Literal["analyse"]
    config: AnalysisOptions = Field(default_factory=AnalysisOptions)


class ThemesNode(_Node):
    type: Literal["themes"]
    config: ThemesConfig = Field(default_factory=ThemesConfig)


class ChartNode(_Node):
    type: Literal["chart"]
    config: ChartConfig


class RoadmapNode(_Node):
    type: Literal["roadmap"]
    config: RoadmapConfig = Field(default_factory=RoadmapConfig)


class ForecastNode(_Node):
    type: Literal["forecast"]
    config: ForecastConfig = Field(default_factory=ForecastConfig)


class WhatIfNode(_Node):
    type: Literal["whatif"]
    config: WhatIfConfig = Field(default_factory=WhatIfConfig)


WorkflowNode = Annotated[
    Union[SourceNode, FilterNode, AnalyseNode, ThemesNode, ChartNode, RoadmapNode, ForecastNode, WhatIfNode],
    Field(discriminator="type"),
]


class Edge(Strict):
    id: Id
    source: Id
    target: Id


def _has_cycle(ids: list[str], edges: list[Edge]) -> bool:
    """Kahn's algorithm: whatever cannot be taken off the front of the queue sits on a cycle."""
    incoming = {i: 0 for i in ids}
    outgoing: dict[str, list[str]] = {i: [] for i in ids}
    for e in edges:
        incoming[e.target] += 1
        outgoing[e.source].append(e.target)
    queue = [i for i, n in incoming.items() if n == 0]
    seen = 0
    while queue:
        node = queue.pop()
        seen += 1
        for nxt in outgoing[node]:
            incoming[nxt] -= 1
            if incoming[nxt] == 0:
                queue.append(nxt)
    return seen != len(ids)


class WorkflowDoc(Strict):
    v: Literal[1] = 1
    nodes: list[WorkflowNode] = Field(default_factory=list, max_length=MAX_NODES)
    edges: list[Edge] = Field(default_factory=list, max_length=MAX_EDGES)

    @model_validator(mode="after")
    def wired_sensibly(self) -> "WorkflowDoc":
        ids = [n.id for n in self.nodes]
        _unique(ids, "node id")
        _unique([e.id for e in self.edges], "edge id")
        known = set(ids)
        types = {n.id: n.type for n in self.nodes}
        fed: set[str] = set()
        for e in self.edges:
            if e.source not in known or e.target not in known:
                raise ValueError(f"connection {e.id} joins a node that does not exist")
            if e.source == e.target:
                raise ValueError("a node cannot feed itself")
            if types[e.target] == "source":
                raise ValueError("a Source takes no input")
            if e.target in fed:
                raise ValueError("each node takes one input")
            fed.add(e.target)
        if _has_cycle(ids, self.edges):
            raise ValueError("the connections form a loop")
        return self


# ---------------------------------------------------------------- entry points

DOCS: dict[str, type[BaseModel]] = {"workflow": WorkflowDoc, "dashboard": DashboardDoc}


class BadDocument(ValueError):
    """The document cannot be saved; the message is safe to show."""


def validated(kind: str, raw: dict) -> dict:
    """The document as it will be stored (JSON-ready, defaults filled in), or BadDocument saying what is wrong."""
    try:
        doc = DOCS[kind].model_validate(raw)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        raise BadDocument(f"{where}: {first['msg']}" if where else first["msg"]) from exc
    stored = doc.model_dump(mode="json")
    if len(json.dumps(stored, separators=(",", ":")).encode()) > MAX_DOC_BYTES:
        raise BadDocument(f"This {kind} is too large to save (the limit is {MAX_DOC_BYTES // 1024} KB)")
    return stored
