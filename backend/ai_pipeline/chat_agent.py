"""Chat that can look things up: the model may call read-only tools over the campaign before it answers.

The chat still starts with one search on the question, so a plain question is answered in one call, as before. Questions
that need counts, rankings, segments or the roadmap can call tools. The guardrails follow the grouping agent
(analysis/clustering.py):
- at most MAX_STEPS turns with tools, then one more call without tools to answer from what was gathered;
- a repeated call with the same arguments is answered from a cache, so it costs nothing;
- a bad argument (an unknown theme, say) goes back to the model as an error it can correct; a tool that fails
  MAX_TOOL_ERRORS times is switched off for the rest of the answer;
- tools only read, and the toolbox is scoped to one campaign by the caller.

Passages found by tools are numbered after the first ones and cited as [n], so their quotes are checked against the
stored text as before (chat.py). Computed data is numbered D1, D2 and cited as [D1]; the caller checks that every figure
in an answer that relies on data appears in that data.

Nothing here touches the database or a provider: the caller passes the toolbox and the model call.
"""

import json
import logging
from dataclasses import dataclass, field
from typing import Callable, Protocol

from ai_pipeline import chat as chat_logic
from ai_pipeline.providers import Completion
from ai_pipeline.retrieval import Hit

logger = logging.getLogger("synapsed.chat_agent")

MAX_STEPS = 5
MAX_TOOL_ERRORS = 2
MAX_RESULT_CHARS = 12000  # one tool result in the prompt; longer ones are cut

TOOL_RULES = """
You can also look things up in this campaign with tools before you answer.
- Questions about how many, which is most or least, rankings, customer segments, scores or the roadmap need campaign data:
  call the matching tool even when the sources above mention the topic, because a few passages are not a count.
- How many sources or mentions something has comes from theme_stats or segment_breakdown. Never count passages from
  the sources or from search_sources: they are a sample, not every mention.
- Questions about what customers said can be answered from the sources above, or with search_sources for more.
- search_sources finds more passages. They come back numbered like the sources above and are cited the same way, [n].
- list_pain_points also returns quotes numbered as sources, cited [n].
- The other tools (theme_stats, list_pain_points, segment_breakdown, get_roadmap and any analysis tool) return computed
  campaign data numbered D1, D2 and so on.
  Facts from it count as stated: cite them inline as [D1] right after the claim. Do not put data in the "sources" list,
  which is only for numbered sources you quote. Use only numbers that appear in the data; never calculate new totals or percentages.
  State the figures that support the answer (the count, share or score), not only the conclusion.
- open_source shows more of a source you already have, by its number.
- A tool result that starts with "error" says what to fix; try once more or answer without it.
When you have what you need, reply with the JSON answer (no tool call). If neither the sources nor the data answer the
question, set "answer" to null."""

ANALYSIS_RULES = """
- forecast_trend and what_if_weights return estimates. Call them estimates in the answer; give a forecast with its range
  (low to high) and say a what-if changes nothing. If forecast_trend has no forecast, say why, using its note.
- recent_changes covers only the last 7 days; opportunity_matrix and campaign_health describe the campaign as it is now."""

FINAL_NOTE = "That is the limit for lookups. Answer now from the sources and data you have, as the JSON answer."


class ToolError(Exception):
    """A tool call the model can correct: the message goes back to it."""


class Toolbox(Protocol):
    schemas: list[dict]
    hits: list[Hit]  # every citable passage so far; [n] is hits[n - 1]
    data: list[dict]  # every data result so far; [Dn] is data[n - 1]

    def run(self, name: str, arguments: dict) -> str: ...


ToolLlm = Callable[[list[dict], list[dict] | None], Completion]  # (messages, tools or None for the final JSON answer)


@dataclass
class ToolUse:
    tool: str
    arguments: dict
    ok: bool
    cached: bool = False


@dataclass
class AgentRun:
    messages: list[dict]  # the conversation so far, ending before the final answer
    completion: Completion  # the call whose text is the answer
    completions: list[Completion] = field(default_factory=list)  # every model call, in order
    uses: list[ToolUse] = field(default_factory=list)
    steps: int = 0  # model turns that called tools
    forced: bool = False  # the step limit was reached, so a last call without tools answered


def build_messages(question: str, hits: list[Hit], history: list[dict] | None = None, analysis: bool = False) -> list[dict]:
    """Today's grounded prompt with the tool rules added to the system message (and the analysis rules, when offered)."""
    messages = chat_logic.build_messages(question, hits, history)
    rules = TOOL_RULES + (ANALYSIS_RULES if analysis else "")
    messages[0] = {"role": "system", "content": messages[0]["content"] + "\n" + rules}
    return messages


def plain_messages(messages: list[dict]) -> list[dict]:
    """The conversation without tool-call turns, for a call that offers no tools: providers refuse tool messages then
    (Groq answers HTTP 400). Each lookup and its result become ordinary text."""
    plain: list[dict] = []
    for m in messages:
        if m["role"] == "assistant" and m.get("tool_calls"):
            asked = "; ".join(f"{c['function']['name']}({c['function']['arguments']})" for c in m["tool_calls"])
            plain.append({"role": "assistant", "content": f"Looking up: {asked}"})
        elif m["role"] == "tool":
            plain.append({"role": "user", "content": f"Lookup result:\n{m['content']}"})
        else:
            plain.append(m)
    return plain


def _assistant_turn(completion: Completion) -> dict:
    return {"role": "assistant", "content": completion.text or None, "tool_calls": [
        {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.raw_arguments or json.dumps(c.arguments)},
         **({"extra_content": c.extra} if c.extra else {})}  # Gemini refuses the next turn without its thought_signature
        for c in completion.tool_calls]}


def run(
    messages: list[dict], tools: Toolbox, llm: ToolLlm, *, max_steps: int = MAX_STEPS,
    on_completion: Callable[[Completion], None] | None = None,
) -> AgentRun:
    """Let the model call tools until it answers or reaches the step limit. Raises AllProvidersFailed from `llm`."""
    messages = list(messages)
    completions: list[Completion] = []
    uses: list[ToolUse] = []
    cache: dict[str, str] = {}
    errors: dict[str, int] = {}

    def call(with_tools: bool) -> Completion:
        completion = llm(messages if with_tools else plain_messages(messages), tools.schemas if with_tools else None)
        completions.append(completion)
        if on_completion:
            on_completion(completion)
        return completion

    steps = 0
    completion = call(True)
    while completion.tool_calls:
        if steps >= max_steps:
            messages.append({"role": "user", "content": FINAL_NOTE})
            final = call(False)
            return AgentRun(messages, final, completions, uses, steps, forced=True)
        steps += 1
        messages.append(_assistant_turn(completion))
        for tool_call in completion.tool_calls:
            key = f"{tool_call.name}:{json.dumps(tool_call.arguments, sort_keys=True)}"
            if key in cache:
                result, ok, cached = cache[key], not cache[key].startswith("error"), True
            elif errors.get(tool_call.name, 0) >= MAX_TOOL_ERRORS:
                result, ok, cached = f"error: {tool_call.name} is not available for the rest of this answer", False, False
            else:
                cached = False
                try:
                    result, ok = tools.run(tool_call.name, tool_call.arguments), True
                except ToolError as exc:
                    result, ok = f"error: {exc}", False
                except Exception:
                    logger.warning("Chat tool %s failed", tool_call.name, exc_info=True)
                    result, ok = f"error: {tool_call.name} failed; answer without it", False
                if not ok:
                    errors[tool_call.name] = errors.get(tool_call.name, 0) + 1
                cache[key] = result
            uses.append(ToolUse(tool_call.name, tool_call.arguments, ok, cached))
            messages.append({"role": "tool", "tool_call_id": tool_call.id, "content": result[:MAX_RESULT_CHARS]})
        completion = call(True)
    return AgentRun(messages, completion, completions, uses, steps)
