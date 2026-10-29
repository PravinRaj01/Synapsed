from ai_pipeline import anomalies as an
from ai_pipeline.anomalies import ThemeWeeks


def theme(label, counts, severity=None):
    """counts: this week first, then each earlier week. Severity (an average) defaults to 3 for every mention."""
    c = dict(enumerate(counts))
    sev = {w: n * (severity[w] if severity else 3) for w, n in c.items()}
    return ThemeWeeks(label.lower(), label, c, sev)


def test_how_many_earlier_weeks_there_are_to_compare_with():
    assert [an.history_weeks(d) for d in (0, 3, 7, 8, 14, 15, 21, 40, 400)] == [0, 0, 0, 1, 1, 2, 2, 4, 4]


def test_nothing_is_flagged_without_two_earlier_weeks_to_call_usual():
    spike = [theme("Exports", [9, 1, 1])]
    assert an.find(spike, 10) == []  # 10 days of data: one earlier week
    assert an.find(spike, 15)  # 15 days: two


def test_a_theme_far_above_its_usual_week_is_a_spike_with_a_reason():
    flags = an.find([theme("Exports", [6, 2, 2, 2])], 28)
    assert [(f["kind"], f["label"], f["current"], f["usual"]) for f in flags] == [("spike", "Exports", 6, 2.0)]
    assert flags[0]["message"] == "Exports is up: 6 mentions in the last 7 days against about 2 in a usual week."


def test_a_theme_that_was_not_there_before_is_new():
    flags = an.find([theme("Billing", [4, 0, 0, 0])], 28)
    assert flags[0]["kind"] == "new" and "none before" in flags[0]["message"]


def test_a_small_rise_or_a_handful_of_mentions_is_not_a_signal():
    assert an.find([theme("Exports", [3, 3, 2, 2])], 28) == []  # 3 against about 2.3 is under the ratio
    assert an.find([theme("Exports", [2, 0, 0, 0])], 28) == []  # two mentions is noise, even from nothing
    assert an.find([theme("Exports", [4, 4, 4, 4])], 28) == []  # the usual


def test_a_theme_getting_more_severe_is_flagged_even_when_its_volume_is_steady():
    flags = an.find([theme("Exports", [4, 4, 4, 4], severity={0: 4.5, 1: 3, 2: 3, 3: 3})], 28)
    assert [f["kind"] for f in flags] == ["severity"] and "4.5" in flags[0]["message"]


def test_the_strongest_come_first_and_only_a_few_are_shown():
    themes = [theme(f"T{i}", [3 + i, 1, 1, 1]) for i in range(8)]
    flags = an.find(themes, 28)
    assert len(flags) == an.MAX_FLAGS
    assert [f["label"] for f in flags] == ["T7", "T6", "T5", "T4", "T3"]  # the biggest jump first


def test_only_the_earlier_weeks_that_exist_set_the_usual():
    # 16 days of data: two earlier weeks (the third and fourth are not in the campaign's life, so they do not drag the average to zero)
    flags = an.find([theme("Exports", [4, 3, 3, 0])], 16)
    assert flags == []
