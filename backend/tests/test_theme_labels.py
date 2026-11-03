"""Theme names are names, not the start of a sentence. No database or network."""

import pytest

from ai_pipeline.analysis.theme_nodes import MAX_LABEL, ends_mid_sentence, fallback_label, tidy_label

# The three names reported in GitHub #209.
CUT = ["An unpleasant sour smell emerges in", "Support replies in English only and", "It took two weeks for Jiivi"]


@pytest.mark.parametrize("label", CUT[:2])
def test_a_name_that_stops_on_a_connecting_word_is_found(label):
    assert ends_mid_sentence(label)


@pytest.mark.parametrize("label", ["Incorrect fill-level sensor", "Lid Closure Issues", "Sync and notification delays", "Offer a rebate or price reduction"])
def test_real_names_are_left_alone(label):
    assert not ends_mid_sentence(label)
    assert tidy_label(label) == label


def test_a_cut_name_loses_its_dangling_words():
    assert tidy_label("An unpleasant sour smell emerges in") == "An unpleasant sour smell emerges"
    assert tidy_label("Support replies in English only and") == "Support replies in English only"
    assert tidy_label("Prices of the") == "Prices"


def test_end_punctuation_and_spacing_are_tidied():
    assert tidy_label("  Lid   does not close.\n") == "Lid does not close"


def test_a_name_over_the_limit_is_cut_at_a_clause_break_not_in_the_middle_of_a_phrase():
    text = "Customers say the bin smells sour after cooked food, and the lid then fails to close properly " + "x" * 30
    out = tidy_label(text)
    assert len(out) <= MAX_LABEL
    assert out == "Customers say the bin smells sour after cooked food"


def test_the_fallback_is_a_whole_pain_point_never_its_first_words():
    examples = ["Cannot produce one ledger file for auditors because exports time out every single time we try", "Exports time out on large accounts."]
    assert fallback_label(examples) == "Exports time out on large accounts"


def test_the_fallback_takes_the_first_whole_one_that_is_short_enough():
    assert fallback_label(["Lid does not close", "Smell"]) == "Lid does not close"


def test_with_only_long_pain_points_the_fallback_is_the_shortest_whole_one():
    long = "The app keeps saying the bin is full when it is half empty"
    longer = long + " and nobody replies"
    assert fallback_label([longer, long]) == long


def test_a_pain_point_too_long_to_fit_is_cut_at_a_clause_break():
    text = "Staff keep putting tissues and straws in the bin, which blocks the grinder and makes the motor sound like it is struggling to cope"
    out = fallback_label([text])
    assert out == "Staff keep putting tissues and straws in the bin"
    assert not ends_mid_sentence(out)


def test_the_issue_examples_never_come_out_ending_on_a_connecting_word():
    for label in CUT:
        assert not ends_mid_sentence(tidy_label(label))


def test_nothing_to_go_on_is_unnamed():
    assert fallback_label([]) == "Unnamed theme"
    assert fallback_label(["", "   "]) == "Unnamed theme"
