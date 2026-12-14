"""The chat's read-only tools over one campaign (see ai_pipeline/chat_agent.py for the loop and its guardrails).

Each tool wraps code the app already uses for its pages (report.py), so chat and the screens give the same numbers.
Every call goes through the same access check as the pages (the user's own transaction and row-level security), and
themes and segments are looked up by name inside this campaign only, so a model cannot reach another campaign by id.

Results are short: at most MAX_ROWS rows, ids left out, names and numbers only. Passages and quotes are returned as
fenced, numbered sources (the same format as the first search), so the answer can cite and quote them; computed data is
returned as JSON with its own number, cited as [D1].
"""

import json
from typing import Callable
from uuid import UUID

from fastapi import HTTPException

from ai_pipeline import chat as chat_logic
from ai_pipeline import executive, forecast
from ai_pipeline.chat_agent import ToolError
from ai_pipeline.retrieval import Hit
from app.api import insights, notifications, report, scenario
from app.api.executive import HEALTH_FORMULA
from app.core.auth import AuthUser
from app.core.database import user_tx

MAX_ROWS = 12
MAX_PASSAGES = 8  # a passage is up to 1,200 characters and is resent on every later step
DEFAULT_PASSAGES = 6
DEFAULT_PAIN_POINTS = 8
OPEN_CHARS = 4000  # how much of a source open_source shows, around the passage already seen
OPEN_BEFORE = 1500
LANES = ("now", "next", "later")
MAX_FORECAST_WEEKS = 8

Retrieve = Callable[[str, list[UUID] | None, int], list[Hit]]


def _string(description: str) -> dict:
    return {"type": "string", "description": description}


SCHEMAS = [
    {"type": "function", "function": {
        "name": "search_sources",
        "description": "Search the approved sources for passages about a topic. Use it for what customers said. It returns a "
                       "few passages, not every mention, so never count its results.",
        "parameters": {"type": "object", "properties": {
            "query": _string("What to look for, in a few words"),
            "segment": _string("Optional: only sources from this customer segment, by name"),
            "limit": {"type": "integer", "description": f"How many passages, 1 to {MAX_PASSAGES} (default {DEFAULT_PASSAGES})"},
        }, "required": ["query"]},
    }},
    {"type": "function", "function": {
        "name": "theme_stats",
        "description": "Themes (grouped problems) with mentions, sources, Business Impact (0-100), average severity, tone and "
                       "the segments that raise them, strongest first. Use it for rankings, and for how many mentions or "
                       "sources a theme has.",
        "parameters": {"type": "object", "properties": {
            "theme": _string("Optional: one theme, by name"),
            "segment": _string("Optional: rank themes by how often this segment raises them"),
        }},
    }},
    {"type": "function", "function": {
        "name": "list_pain_points",
        "description": "Individual pain points and feature requests with the quote behind each, most severe first.",
        "parameters": {"type": "object", "properties": {
            "theme": _string("Optional: theme name"),
            "segment": _string("Optional: segment name"),
            "severity_min": {"type": "integer", "description": "Optional: 1 to 5"},
            "kind": {"type": "string", "enum": ["pain_point", "feature_request"]},
            "sentiment": {"type": "string", "enum": ["positive", "neutral", "negative"]},
            "query": _string("Optional: words that must appear in the pain point or its quote"),
            "limit": {"type": "integer", "description": f"1 to {MAX_ROWS} (default {DEFAULT_PAIN_POINTS})"},
        }},
    }},
    {"type": "function", "function": {
        "name": "segment_breakdown",
        "description": "Why one theme ranks where it does: each segment's pain points and share of its score, the severity "
                       "spread, how many sources, and the confidence score.",
        "parameters": {"type": "object", "properties": {"theme": _string("Theme name")}, "required": ["theme"]},
    }},
    {"type": "function", "function": {
        "name": "get_roadmap",
        "description": "The roadmap board: items in Now, Next and Later with their ICE score (Impact x Confidence x Ease) "
                       "and its parts, and the theme behind each.",
        "parameters": {"type": "object", "properties": {
            "lane": {"type": "string", "enum": list(LANES)},
            "theme": _string("Optional: only items for this theme"),
        }},
    }},
    {"type": "function", "function": {
        "name": "open_source",
        "description": "More of a source you already have, by its number, with its title and customer segment.",
        "parameters": {"type": "object", "properties": {"source": {"type": "integer", "description": "The source number n"}},
                       "required": ["source"]},
    }},
]


# The analysis the app computes for its pages. Offered only with CHAT_ANALYSIS_TOOLS, because smaller models choose tools
# worse as the list grows; evals/eval_chat_tools.py measures both lists on the same questions.
ANALYSIS_SCHEMAS = [
    {"type": "function", "function": {
        "name": "recent_changes",
        "description": "What changed in the last 7 days: themes that are new, mentioned more than usual, or getting more severe.",
        "parameters": {"type": "object", "properties": {}},
    }},
    {"type": "function", "function": {
        "name": "forecast_trend",
        "description": "Weekly new pain points for the campaign or one theme, and a forecast for the coming weeks with its range. "
                       "An estimate from past weeks, not a prediction; needs 4 complete weeks of data.",
        "parameters": {"type": "object", "properties": {
            "theme": _string("Optional: one theme, by name (default: the whole campaign)"),
            "weeks": {"type": "integer", "description": f"How many weeks ahead, 1 to {MAX_FORECAST_WEEKS} (default 4)"},
        }},
    }},
    {"type": "function", "function": {
        "name": "what_if_weights",
        "description": "What would rank first if customer segments counted differently: Business Impact and rank of each theme "
                       "before and after new segment weights. Computes only; nothing is saved.",
        "parameters": {"type": "object", "properties": {
            "weights": {"type": "array", "description": "The segments to change", "items": {"type": "object", "properties": {
                "segment": _string("Segment name"),
                "weight": {"type": "number", "description": f"The new weight, 0 to {scenario.MAX_WEIGHT:g}"},
            }, "required": ["segment", "weight"]}},
        }, "required": ["weights"]},
    }},
    {"type": "function", "function": {
        "name": "opportunity_matrix",
        "description": "Every theme placed by how often it is raised and its Business Impact, in quadrants, with the ICE score "
                       "and lane of its roadmap item.",
        "parameters": {"type": "object", "properties": {}},
    }},
    {"type": "function", "function": {
        "name": "campaign_health",
        "description": "The campaign's health score (0-100) and label, how it is worked out, and its totals: sources, pain "
                       "points, critical ones, feature requests, themes, segments.",
        "parameters": {"type": "object", "properties": {}},
    }},
]


def _limit(value, default: int, most: int = MAX_ROWS) -> int:
    try:
        return max(1, min(most, int(value))) if value is not None else default
    except (TypeError, ValueError):
        raise ToolError(f"limit must be a whole number from 1 to {most}") from None


class CampaignTools:
    """The tools for one user and campaign. `hits` starts with the first search's passages; tools add to it."""

    def __init__(self, user_id: UUID, campaign_id: UUID, retrieve: Retrieve, first_hits: list[Hit], analysis: bool = False):
        self.schemas = SCHEMAS + (ANALYSIS_SCHEMAS if analysis else [])
        self.offered = {s["function"]["name"] for s in self.schemas}
        self.user = AuthUser(id=user_id)
        self.campaign_id = campaign_id
        self.retrieve = retrieve
        self.hits: list[Hit] = list(first_hits)
        self.data: list[dict] = []
        self.opened: set[int] = set()  # source numbers made by open_source: their citations need the right chunk
        self._names: dict[str, list[dict]] | None = None

    # ------------------------------------------------------------ plumbing

    def run(self, name: str, arguments: dict) -> str:
        handler = getattr(self, f"_tool_{name}", None) if name in self.offered else None
        if handler is None:
            raise ToolError(f"there is no tool called '{name[:40]}'")
        return handler(arguments or {})

    def _all(self, kind: str) -> list[dict]:
        """This campaign's themes or segments (id, name), loaded once per answer."""
        if self._names is None:
            with user_tx(self.user.id) as conn:
                self._names = {
                    "theme": conn.execute("select id, label as name from themes where campaign_id = %s order by label",
                                          (self.campaign_id,)).fetchall(),
                    "segment": conn.execute("select id, name from segments where campaign_id = %s order by name",
                                            (self.campaign_id,)).fetchall(),
                }
        return self._names[kind]

    def _lookup(self, kind: str, value) -> dict:
        """A theme or segment of this campaign by name: exact, else the one name that contains it."""
        name = " ".join(str(value or "").split()).lower()
        rows = self._all(kind)
        if not name:
            raise ToolError(f"{kind} is required")
        found = [r for r in rows if r["name"].lower() == name] or [r for r in rows if name in r["name"].lower()]
        if len(found) == 1:
            return found[0]
        known = "; ".join(r["name"] for r in rows) or "none yet"
        raise ToolError(f"no single {kind} matches '{str(value)[:60]}'. The {kind}s are: {known}")

    def _source(self, hit: Hit) -> int:
        """The source number of a passage, adding it when it is new (the same chunk keeps its number)."""
        for n, known in enumerate(self.hits, start=1):
            if (known.chunk_id, known.start_offset, known.end_offset) == (hit.chunk_id, hit.start_offset, hit.end_offset):
                return n
        self.hits.append(hit)
        return len(self.hits)

    def _data(self, kind: str, payload: dict) -> str:
        self.data.append({"tool": kind, **payload})
        return json.dumps({"data": f"D{len(self.data)}", **payload}, ensure_ascii=False, default=str)

    def _fenced(self, numbers: list[int]) -> str:
        return "\n\n".join(chat_logic._fenced(n, self.hits[n - 1]) for n in numbers)

    # ------------------------------------------------------------ the tools

    def _tool_search_sources(self, args: dict) -> str:
        query = " ".join(str(args.get("query") or "").split())
        if len(query) < 2:
            raise ToolError("query is required")
        limit = _limit(args.get("limit"), DEFAULT_PASSAGES, MAX_PASSAGES)
        only = None
        if args.get("segment"):
            segment = self._lookup("segment", args["segment"])
            with user_tx(self.user.id) as conn:
                only = [r["id"] for r in conn.execute(
                    "select id from resources where campaign_id = %s and segment_id = %s and status = 'approved'",
                    (self.campaign_id, segment["id"])).fetchall()]
            if not only:
                return f"No approved sources from the {segment['name']} segment."
        found = self.retrieve(query[:300], only, limit)
        if not found:
            return f"No passages matched '{query}'."
        # Said where the model is about to count: it ignored the same rule in the system prompt (evals, #320).
        return (f"Passages for '{query}' ({len(found)} best matches, a sample, not every mention; for how many sources or "
                f"mentions a theme has, use theme_stats):\n\n" + self._fenced([self._source(h) for h in found]))

    def _tool_theme_stats(self, args: dict) -> str:
        rows = report.list_themes(self.campaign_id, self.user)
        if args.get("theme"):
            theme = self._lookup("theme", args["theme"])
            rows = [r for r in rows if str(r["id"]) == str(theme["id"])]
        segment = self._lookup("segment", args["segment"]) if args.get("segment") else None

        def in_segment(row) -> int:
            return next((s["insights"] for s in row["segments"] if s["segment_id"] == str(segment["id"])), 0)

        if segment:
            rows = sorted((r for r in rows if in_segment(r)), key=lambda r: -in_segment(r))
        themes = [{
            "theme": r["label"], "mentions": r["frequency"], "sources": r["sources"],
            "business_impact": round(float(r["business_impact"]), 1), "average_severity": r["average_severity"],
            "tone": r["sentiment"], "feature_requests": r["kinds"].get("feature_request", 0),
            **({f"mentions_from_{segment['name']}": in_segment(r)} if segment else {}),
            "segments": {s["name"]: s["insights"] for s in r["segments"]},
        } for r in rows[:MAX_ROWS]]
        order = f"mentions from the {segment['name']} segment" if segment else "Business Impact"
        return self._data("theme_stats", {"ranked_by": order, "themes_in_campaign": len(self._all("theme")), "themes": themes})

    def _tool_list_pain_points(self, args: dict) -> str:
        theme = self._lookup("theme", args["theme"]) if args.get("theme") else None
        segment = self._lookup("segment", args["segment"]) if args.get("segment") else None
        try:
            severity = int(args.get("severity_min") or 1)
        except (TypeError, ValueError):
            raise ToolError("severity_min must be a whole number from 1 to 5") from None
        if not 1 <= severity <= 5:
            raise ToolError("severity_min must be from 1 to 5")
        kind, sentiment = args.get("kind"), args.get("sentiment")
        if kind not in (None, "", "pain_point", "feature_request"):
            raise ToolError("kind must be pain_point or feature_request")
        if sentiment not in (None, "", "positive", "neutral", "negative"):
            raise ToolError("sentiment must be positive, neutral or negative")
        query = " ".join(str(args.get("query") or "").split())[:200] or None
        page = report.list_insights(
            self.campaign_id, theme_id=theme["id"] if theme else None, segment_id=str(segment["id"]) if segment else None,
            severity_min=severity, kind=kind or None, sentiment=sentiment or None, resource_id=None, q=query,
            sort="severity", limit=_limit(args.get("limit"), DEFAULT_PAIN_POINTS), offset=0, user=self.user)
        items = page["items"]
        chunks = self._chunks_of([i["id"] for i in items])
        rows, numbers = [], []
        for item in items:
            n = None
            chunk = chunks.get(str(item["id"]))
            if item["quote"] and chunk:
                n = self._source(Hit(chunk, item["resource_id"], item["resource_title"], item["quote"],
                                     item["start_offset"], item["end_offset"]))
                numbers.append(n)
            rows.append({"quote_source": n, "pain_point": item["summary_text"], "theme": item["theme"], "segment": item["segment"],
                         "severity": item["severity"], "tone": item["sentiment"], "kind": item["kind"], "from": item["resource_title"]})
        text = self._data("list_pain_points", {"matching": page["total"], "shown": len(rows), "pain_points": rows})
        return text + ("\n\nQuotes:\n\n" + self._fenced(numbers) if numbers else "")

    def _chunks_of(self, insight_ids: list) -> dict[str, UUID]:
        """The passage holding each pain point's first quote, so the quote can be cited."""
        if not insight_ids:
            return {}
        with user_tx(self.user.id) as conn:
            rows = conn.execute(
                """select distinct on (c.insight_id) c.insight_id, coalesce(c.chunk_id, (
                          select k.id from resource_chunks k where k.resource_id = c.resource_id
                            and k.start_offset <= c.start_offset and k.end_offset >= c.end_offset order by k.chunk_index limit 1)) as chunk_id
                   from citations c where c.insight_id = any(%s) order by c.insight_id, c.start_offset""",
                (insight_ids,)).fetchall()
        return {str(r["insight_id"]): r["chunk_id"] for r in rows if r["chunk_id"]}

    def _tool_segment_breakdown(self, args: dict) -> str:
        theme = self._lookup("theme", args.get("theme"))
        b = report.theme_breakdown(theme["id"], self.user)
        return self._data("segment_breakdown", {
            "theme": b["label"], "business_impact": round(b["business_impact"], 1),
            "segments": [{"segment": s["name"], "weight": s["weight"], "pain_points": s["insights"],
                          "share_of_score_percent": round(s["share"] * 100, 1)} for s in b["segments"]],
            "pain_points_by_severity": b["severity"], "tone": b["sentiment"], "sources": b["source_count"],
            "confidence_score": b["confidence"]["score"],
        })

    def _tool_get_roadmap(self, args: dict) -> str:
        lane = args.get("lane") or None
        if lane not in (None, *LANES):
            raise ToolError("lane must be now, next or later")
        theme = self._lookup("theme", args["theme"]) if args.get("theme") else None
        items = report.list_roadmap(self.campaign_id, self.user)
        if lane:
            items = [i for i in items if i["horizon"] == lane]
        if theme:
            items = [i for i in items if str(i["theme_id"]) == str(theme["id"])]
        items = sorted(items, key=lambda i: (LANES.index(i["horizon"]), -i["ice_score"], i["title"]))
        return self._data("get_roadmap", {"items_shown": min(len(items), MAX_ROWS), "items": [{
            "title": i["title"], "lane": i["horizon"], "ice_score": i["ice_score"], "impact": i["impact_score"],
            "confidence": i["confidence_score"], "ease": i["ease_score"], "theme": i["theme"],
            "description": i["description"][:240],
        } for i in items[:MAX_ROWS]]})

    def _tool_open_source(self, args: dict) -> str:
        try:
            n = int(args.get("source"))
        except (TypeError, ValueError):
            raise ToolError("source must be a source number") from None
        if not 1 <= n <= len(self.hits):
            raise ToolError(f"source must be a number from 1 to {len(self.hits)}")
        seen = self.hits[n - 1]
        with user_tx(self.user.id) as conn:
            row = conn.execute(
                """select r.title, r.content, s.name as segment from resources r left join segments s on s.id = r.segment_id
                   where r.id = %s and r.campaign_id = %s""", (seen.resource_id, self.campaign_id)).fetchone()
        if row is None:
            raise ToolError("that source is not in this campaign")
        start = max(0, seen.start_offset - OPEN_BEFORE)
        end = min(len(row["content"]), start + OPEN_CHARS)
        before = len(self.hits)
        number = self._source(Hit(seen.chunk_id, seen.resource_id, row["title"], row["content"][start:end], start, end))
        if number > before:  # a new, wider passage; a short source opened whole is the passage already shown
            self.opened.add(number)
        where = f" ({row['segment']} segment)" if row["segment"] else ""
        part = "the whole source" if start == 0 and end == len(row["content"]) else f"characters {start} to {end} of {len(row['content'])}"
        return f"Source {n} opened{where}, {part}:\n\n" + self._fenced([number])

    # ------------------------------------------------------------ analysis (see ANALYSIS_SCHEMAS)

    def _tool_recent_changes(self, args: dict) -> str:
        with user_tx(self.user.id) as conn:
            flags, days = notifications.anomalies_for(conn, self.campaign_id)
        return self._data("recent_changes", {
            "days_of_data": round(days), "window": "the last 7 days against the weeks before",
            "changes": [{"theme": f["label"], "kind": f["kind"], "what": f["message"]} for f in flags],
            **({} if flags else {"note": "Nothing stands out this week."}),
        })

    def _tool_forecast_trend(self, args: dict) -> str:
        weeks = _limit(args.get("weeks"), 4, MAX_FORECAST_WEEKS)
        theme = self._lookup("theme", args["theme"]) if args.get("theme") else None
        out = scenario.forecast_trend(self.campaign_id, scenario.ForecastRequest(
            metric="insights", theme_id=theme["id"] if theme else None, horizon_weeks=weeks, narrative=False), self.user)
        recent = [p for p in out["series"] if not p["partial"]][-8:]
        return self._data("forecast_trend", {
            "estimate": True, "of": f"new pain points and requests per week, {theme['name'] if theme else 'whole campaign'}",
            "recent_weeks": [{"week": p["week"], "count": p["value"]} for p in recent],
            "trend": out["trend"], "weekly_change": out.get("weekly_change"), "method": out["method"],
            "forecast": [{"week": p["week"], "estimate": p["value"], "low": p["lower"], "high": p["upper"]} for p in out["forecast"] or []],
            "note": out["note"],
        })

    def _tool_what_if_weights(self, args: dict) -> str:
        changes = args.get("weights")
        if not isinstance(changes, list) or not changes:
            raise ToolError("weights must be a list of {segment, weight}")
        weights = {}
        for change in changes[:10]:
            segment = self._lookup("segment", (change or {}).get("segment"))
            try:
                weight = float(change.get("weight"))
            except (TypeError, ValueError):
                raise ToolError(f"weight for {segment['name']} must be a number") from None
            if not 0 <= weight <= scenario.MAX_WEIGHT:
                raise ToolError(f"weight must be from 0 to {scenario.MAX_WEIGHT:g}")
            weights[segment["id"]] = weight
        try:
            out = scenario.scenario(self.campaign_id, scenario.ScenarioRequest(segment_weights=weights, narrative=False), self.user)
        except HTTPException as exc:
            raise ToolError(str(exc.detail)) from None
        return self._data("what_if_weights", {
            "estimate": True, "saved": False, "note": out["note"],
            "weights": [{"segment": w["segment"], "from": w["from"], "to": w["to"]} for w in out["assumptions"]["segment_weights"]],
            "first_before": out["top_before"], "first_after": out["top_after"],
            "themes": [{"theme": t["label"], "impact_before": t["before"]["business_impact"], "impact_after": t["after"]["business_impact"],
                        "rank_before": t["before"]["rank"], "rank_after": t["after"]["rank"]} for t in out["themes"][:MAX_ROWS]],
        })

    def _tool_opportunity_matrix(self, args: dict) -> str:
        with user_tx(self.user.id) as conn:
            matrix = insights.matrix_for(conn, self.campaign_id)
        points = sorted(matrix["points"], key=lambda p: (-p["business_impact"], p["label"]))
        return self._data("opportunity_matrix", {
            "impact_line": matrix["impact_line"], "mentions_line": matrix["frequency_line"],
            "themes": [{"theme": p["label"], "quadrant": p["quadrant_label"], "mentions": p["frequency"],
                        "business_impact": p["business_impact"], "ice_score": p["ice_score"], "lane": p["horizon"]} for p in points[:MAX_ROWS]],
        })

    def _tool_campaign_health(self, args: dict) -> str:
        with user_tx(self.user.id) as conn:
            rows = conn.execute("select sentiment, severity, kind from insights where campaign_id = %s", (self.campaign_id,)).fetchall()
            counts = conn.execute(
                """select (select count(*) from resources where campaign_id = %(c)s and status = 'approved') as sources,
                          (select count(*) from themes where campaign_id = %(c)s) as themes,
                          (select count(*) from segments where campaign_id = %(c)s) as segments""", {"c": self.campaign_id}).fetchone()
        health = executive.health_score(rows)
        return self._data("campaign_health", {
            "health_score": health["score"], "label": health["label"], "how": HEALTH_FORMULA,
            "negative_pain_points": health["negative"], "pain_points_and_requests": len(rows),
            # The threshold sits in a value, not only in the key: the figure check reads values, and answers name it.
            "critical_pain_points": sum(1 for r in rows if r["severity"] >= 4), "critical_means": "severity 4 or 5, of 5",
            "feature_requests": sum(1 for r in rows if r["kind"] == "feature_request"),
            "approved_sources": counts["sources"], "themes": counts["themes"], "segments": counts["segments"],
        })

    def chunk_for(self, n: int, start_offset: int) -> UUID:
        """The passage a citation in an opened source falls in (an opened source spans several)."""
        hit = self.hits[n - 1]
        if n not in self.opened:
            return hit.chunk_id
        with user_tx(self.user.id) as conn:
            row = conn.execute(
                "select id from resource_chunks where resource_id = %s and start_offset <= %s order by start_offset desc limit 1",
                (hit.resource_id, start_offset)).fetchone()
        return row["id"] if row else hit.chunk_id
