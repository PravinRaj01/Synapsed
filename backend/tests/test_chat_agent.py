"""The chat agent's loop and guardrails, with a scripted model and a fake toolbox. No database, no provider."""

import json
from uuid import UUID

import pytest

from ai_pipeline import chat as cl
from ai_pipeline import chat_agent as agent
from ai_pipeline.providers import AllProvidersFailed, Completion, ToolCall
from ai_pipeline.retrieval import Hit


def call(name, n=1, **args):
    return ToolCall(f"call_{name}_{n}", name, args, json.dumps(args))


def reply(*calls, text=""):
    return Completion(text, "groq-fast", "gpt-oss", 100, 20, 300, tool_calls=list(calls))


ANSWER = json.dumps({"answer": "Exports are the strongest theme [D1].", "sources": []})


class Model:
    """Replies in order; records whether each call offered tools."""

    def __init__(self, *replies):
        self.replies, self.offered, self.seen = list(replies), [], []

    def __call__(self, messages, tools):
        self.offered.append(tools is not None)
        self.seen.append(list(messages))
        step = self.replies.pop(0)
        if isinstance(step, Exception):
            raise step
        return step


class Tools:
    schemas = [{"type": "function", "function": {"name": "theme_stats"}}]

    def __init__(self, fail=None, crash=False):
        self.hits, self.data, self.calls, self.fail, self.crash = [], [], [], fail, crash

    def run(self, name, arguments):
        self.calls.append((name, arguments))
        if self.crash:
            raise RuntimeError("database went away")
        if self.fail and name == self.fail:
            raise agent.ToolError("no single theme matches 'Exprts'. The themes are: Report exports time out")
        self.data.append({"tool": name})
        return json.dumps({"data": f"D{len(self.data)}", "themes": [{"theme": "Report exports time out", "mentions": 25}]})


def start():
    return agent.build_messages("Which theme is strongest?", [])


def test_a_question_the_first_search_answers_takes_one_call_and_no_tools():
    model, tools = Model(reply(text=ANSWER)), Tools()
    run = agent.run(start(), tools, model)
    assert run.completion.text == ANSWER and run.steps == 0 and run.uses == [] and tools.calls == []
    assert model.offered == [True]


def test_a_tool_result_goes_back_to_the_model_under_its_call_id():
    model, tools = Model(reply(call("theme_stats")), reply(text=ANSWER)), Tools()
    run = agent.run(start(), tools, model)
    assert run.steps == 1 and [u.tool for u in run.uses] == ["theme_stats"] and run.uses[0].ok
    turn, result = model.seen[1][-2], model.seen[1][-1]
    assert turn["role"] == "assistant" and turn["tool_calls"][0]["id"] == "call_theme_stats_1"
    assert result["role"] == "tool" and result["tool_call_id"] == "call_theme_stats_1" and '"data": "D1"' in result["content"]


def test_the_same_call_twice_is_answered_from_the_cache():
    model, tools = Model(reply(call("theme_stats", 1)), reply(call("theme_stats", 2)), reply(text=ANSWER)), Tools()
    run = agent.run(start(), tools, model)
    assert len(tools.calls) == 1 and [u.cached for u in run.uses] == [False, True]
    assert model.seen[2][-1]["content"] == model.seen[1][-1]["content"]


def test_a_bad_argument_goes_back_as_an_error_and_a_tool_that_keeps_failing_is_switched_off():
    model = Model(reply(call("theme_stats", 1, theme="Exprts")), reply(call("theme_stats", 2, theme="Export?")),
                  reply(call("theme_stats", 3, theme="Exports")), reply(text=ANSWER))
    tools = Tools(fail="theme_stats")
    run = agent.run(start(), tools, model)
    assert model.seen[1][-1]["content"].startswith("error: no single theme matches 'Exprts'. The themes are: Report exports")
    assert len(tools.calls) == 2  # the third call never reaches the tool
    assert "not available for the rest of this answer" in model.seen[3][-1]["content"]
    assert [u.ok for u in run.uses] == [False, False, False]


def test_a_tool_that_crashes_does_not_break_the_answer():
    model, tools = Model(reply(call("theme_stats")), reply(text=ANSWER)), Tools(crash=True)
    run = agent.run(start(), tools, model)
    assert model.seen[1][-1]["content"] == "error: theme_stats failed; answer without it" and run.completion.text == ANSWER


def test_at_the_step_limit_the_model_must_answer_without_tools():
    model = Model(*[reply(call("theme_stats", n, theme=f"t{n}")) for n in range(1, 4)], reply(text=ANSWER))
    run = agent.run(start(), Tools(), model, max_steps=2)
    assert run.forced and run.steps == 2 and run.completion.text == ANSWER
    assert model.offered == [True, True, True, False]  # two turns with tools, the third asks again, then the final call
    assert model.seen[-1][-1] == {"role": "user", "content": agent.FINAL_NOTE}
    final = model.seen[-1]  # a call without tools must carry no tool turns: providers refuse them (Groq: HTTP 400)
    assert not any(m["role"] == "tool" or m.get("tool_calls") for m in final)
    assert any(m["content"].startswith("Looking up: theme_stats(") for m in final if m["role"] == "assistant")
    assert any(m["content"].startswith("Lookup result:\n") for m in final if m["role"] == "user")


def test_plain_messages_keeps_ordinary_turns_and_rewrites_lookups_as_text():
    messages = [{"role": "system", "content": "s"}, {"role": "user", "content": "q"},
                {"role": "assistant", "content": None, "tool_calls": [
                    {"id": "a", "type": "function", "function": {"name": "get_roadmap", "arguments": '{"lane": "now"}'}}]},
                {"role": "tool", "tool_call_id": "a", "content": '{"data": "D1"}'}]
    assert agent.plain_messages(messages) == messages[:2] + [
        {"role": "assistant", "content": 'Looking up: get_roadmap({"lane": "now"})'},
        {"role": "user", "content": 'Lookup result:\n{"data": "D1"}'}]


def test_provider_failure_reaches_the_caller_so_it_can_fall_back():
    with pytest.raises(AllProvidersFailed):
        agent.run(start(), Tools(), Model(AllProvidersFailed(["groq-fast: HTTP 429", "gemini: HTTP 503"])))


def test_every_model_call_is_reported():
    seen = []
    agent.run(start(), Tools(), Model(reply(call("theme_stats")), reply(text=ANSWER)), on_completion=seen.append)
    assert len(seen) == 2


def test_the_tool_rules_are_added_to_the_grounded_prompt():
    system = start()[0]["content"]
    assert system.startswith(cl.SYSTEM_PROMPT) and "[D1]" in system and "never calculate new totals" in system
    assert "Never count passages" in system and "State the figures that support the answer" in system


# ---------------------------------------------------------------- data markers in the answer check

PASSAGE = [Hit(UUID(int=1), UUID(int=2), "Interview", "The export times out every month.", 0, 33)]


def test_a_data_marker_grounds_an_answer_and_is_removed_from_the_text():
    r = cl.parse_answer(json.dumps({"answer": "Report exports is the strongest theme with 25 mentions [D1].", "sources": []}), [], 1)
    assert not r.refused and r.data == [1] and r.answer == "Report exports is the strongest theme with 25 mentions."


def test_data_and_source_markers_together():
    r = cl.parse_answer(json.dumps({"answer": "25 mentions [D1], for example a monthly timeout [1].",
                                    "sources": [{"n": 1, "quote": "The export times out every month."}]}), PASSAGE, 1)
    assert r.data == [1] and [c.verified for c in r.citations] == [True] and r.answer == "25 mentions, for example a monthly timeout [1]."


def test_a_data_marker_for_data_that_was_not_given_does_not_ground_an_answer():
    r = cl.parse_answer(json.dumps({"answer": "Exports lead [D3].", "sources": []}), [], 1)
    assert r.refused and r.reason == "ungrounded"


def test_data_listed_in_sources_instead_of_inline_still_counts():
    r = cl.parse_answer(json.dumps({"answer": "Two items are in Now, with ICE scores 540 and 360.",
                                    "sources": [{"n": "D1", "quote": "ice_score: 540"}, {"n": "d1"}]}), [], 1)
    assert not r.refused and r.data == [1] and r.citations == []
    assert cl.parse_answer(json.dumps({"answer": "x", "sources": [{"n": "D2"}]}), [], 1).refused  # D2 was never given


def test_wide_brackets_some_models_write_are_read_as_ordinary_markers():
    r = cl.parse_answer(json.dumps({"answer": "A monthly timeout 【3】 and 25 mentions 【D1】.",
                                    "sources": [{"n": 3, "quote": "The export times out every month."}]}), PASSAGE * 3, 1)
    assert r.data == [1] and [c.verified for c in r.citations] == [True] and r.answer == "A monthly timeout [3] and 25 mentions."


def test_a_signed_tool_call_is_sent_back_with_its_signature():
    signed = ToolCall("call_1", "theme_stats", {}, "{}", extra={"google": {"thought_signature": "sig"}})
    model = Model(reply(signed), reply(text=ANSWER))
    agent.run(start(), Tools(), model)
    sent = model.seen[1][-2]["tool_calls"][0]
    assert sent["extra_content"] == {"google": {"thought_signature": "sig"}}
    assert "extra_content" not in agent._assistant_turn(reply(call("theme_stats")))["tool_calls"][0]
