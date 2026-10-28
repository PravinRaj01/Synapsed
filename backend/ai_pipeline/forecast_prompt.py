"""Ask for a forecast in words.

The model never produces numbers or ids. It picks from fixed options (the measure, a theme or segment named in this
campaign, a horizon in weeks); the server turns the names into ids and validates everything, and the forecast itself
is still plain code (forecast.py). Anything outside the options is refused.
"""

import logging
from typing import Callable, Literal

from pydantic import BaseModel, Field, ValidationError, field_validator

from ai_pipeline import forecast
from ai_pipeline.providers import Completion, parse_json_reply

logger = logging.getLogger("synapsed.forecast_prompt")

SYSTEM_PROMPT = f"""You turn a product manager's question into the settings of a weekly trend forecast over customer feedback.
Reply with ONLY a JSON object, chosen from these fixed options (anything else is rejected):
- "metric": "insights" (how many pain points and requests per week) | "impact" (weighted pain points per week: severity x customer weight, added up)
- "theme": the exact name of ONE theme from the list below, or null for all themes. Set it only when the question is about that theme.
- "segment": the exact name of ONE customer segment from the list below, or null for all segments. Set it only when the question is about that segment.
- "horizon_weeks": how far ahead, a whole number 1-{forecast.MAX_HORIZON} ("next month" is 4, "next two months" is 8, "next quarter" is 12); 4 if the question does not say
- "title": a short description of what is being forecast
Choose "impact" when the question is about importance, priority, weight or business impact; otherwise "insights".
If the question cannot be answered by a weekly trend of this data (for example it asks about revenue, or a single customer), reply {{"error": "<one short sentence saying why>"}}."""

RETRY_NOTE = "That was not valid ({problem}). Reply again with ONLY the corrected JSON object."


class ForecastRefused(ValueError):
    """The question cannot be turned into a forecast of this data; the message is safe to show the user."""


class Choice(BaseModel):
    metric: Literal["insights", "impact"] = "insights"
    theme: str | None = Field(None, max_length=200)
    segment: str | None = Field(None, max_length=200)
    horizon_weeks: int = Field(4, ge=1, le=forecast.MAX_HORIZON)
    title: str | None = Field(None, max_length=120)

    @field_validator("theme", "segment", mode="before")
    @classmethod
    def blank_is_none(cls, v):
        return v.strip() or None if isinstance(v, str) else v


def build_messages(prompt: str, themes: list[str], segments: list[str]) -> list[dict]:
    context = f"Themes in this campaign: {', '.join(themes[:30]) or 'none yet'}\nCustomer segments: {', '.join(segments[:20]) or 'none'}"
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": f"{context}\n\nQuestion: {prompt}"}]


def _problem(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        first = exc.errors()[0]
        return f"{'.'.join(str(p) for p in first['loc'])}: {first['msg']}"
    return str(exc)[:150]


def _find(name: str | None, known: dict[str, str], what: str) -> str | None:
    """The id for a name the model chose, or ValueError if this campaign has no such thing."""
    if name is None:
        return None
    found = known.get(name.strip().lower())
    if found is None:
        raise ValueError(f"there is no {what} called '{name[:60]}'")
    return found


def summary_line(metric: str, theme: str | None, segment: str | None, weeks: int) -> str:
    what = "Weighted pain points" if metric == "impact" else "Pain points"
    scope = [f"about {theme}" if theme else None, f"from {segment}" if segment else None]
    return f"{what} per week{' ' + ', '.join(s for s in scope if s) if any(scope) else ''}, {weeks} weeks ahead"


def request_from_prompt(
    prompt: str, themes: list[dict], segments: list[dict], llm: Callable[[list[dict]], Completion],
    on_completion: Callable[[Completion], None] | None = None,
) -> dict:
    """The forecast settings for a question: metric, theme_id, segment_id, horizon_weeks and a one-line summary.

    `themes` are {id, label} and `segments` {id, name} of this campaign. Asks the model once more if its first reply is
    invalid. Raises ForecastRefused when the question cannot be forecast, or the model never gives valid settings.
    """
    theme_ids = {t["label"].strip().lower(): str(t["id"]) for t in themes}
    segment_ids = {s["name"].strip().lower(): str(s["id"]) for s in segments}
    messages = build_messages(prompt, [t["label"] for t in themes], [s["name"] for s in segments])
    last: Exception | None = None
    for attempt in range(2):
        completion = llm(messages)
        if on_completion:
            on_completion(completion)
        try:
            data = parse_json_reply(completion.text)
            if isinstance(data, dict) and isinstance(data.get("error"), str) and "metric" not in data:
                raise ForecastRefused(data["error"][:200])
            choice = Choice.model_validate(data)
            theme_id = _find(choice.theme, theme_ids, "theme")
            segment_id = _find(choice.segment, segment_ids, "segment")
            theme_name = next((t["label"] for t in themes if str(t["id"]) == theme_id), None)
            segment_name = next((s["name"] for s in segments if str(s["id"]) == segment_id), None)
            return {
                "metric": choice.metric, "theme_id": theme_id, "segment_id": segment_id, "horizon_weeks": choice.horizon_weeks,
                "summary": summary_line(choice.metric, theme_name, segment_name, choice.horizon_weeks),
            }
        except ForecastRefused:
            raise
        except (ValueError, ValidationError) as exc:
            last = exc
            logger.warning("Forecast settings rejected (attempt %s): %s", attempt + 1, _problem(exc))
            messages = messages + [{"role": "assistant", "content": completion.text[:2000]},
                                   {"role": "user", "content": RETRY_NOTE.format(problem=_problem(exc))}]
    raise ForecastRefused(f"I could not turn that into a forecast ({_problem(last)}). Try rephrasing it.")
