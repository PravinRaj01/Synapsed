"""The product context the AI is given, the PRD prompt that uses it, and short evidence quotes. No database needed."""

from ai_pipeline import prd as prd_logic
from ai_pipeline.context import context_lines

CONTEXT = {"company": "Jiivi and co", "industry": "Composting", "product": "Smart compost bin and app",
           "audience": "Small restaurants", "goal": "Will it launch well?"}
ITEM = {"title": "Animal-proof lid", "description": "Lock the bin", "horizon": "now", "impact_score": 8, "confidence_score": 5,
        "ease_score": 6, "ice_score": 240}
THEME = {"label": "Animal disturbance of trash", "description": "Monkeys open the bins"}
EVIDENCE = [{"n": 1, "summary": "Animals scatter the trash", "severity": 4, "sentiment": "negative", "segment": None, "quote": "monkeys come at night"}]


def test_the_context_block_lists_what_is_known():
    text = context_lines(CONTEXT)
    assert text.startswith("PRODUCT CONTEXT:")
    for value in CONTEXT.values():
        assert value in text
    assert "The product: Smart compost bin and app" in text and "What this research wants to learn: Will it launch well?" in text


def test_blank_fields_are_left_out_and_nothing_known_gives_nothing():
    text = context_lines({"company": "Acme", "industry": None, "product": "", "audience": None, "goal": None})
    assert text == "PRODUCT CONTEXT:\nCompany: Acme"
    assert context_lines({}) == "" and context_lines({"company": None}) == ""


def test_the_prd_prompt_puts_the_product_first_and_tells_the_writer_to_use_it():
    messages = prd_logic.build_messages(ITEM, THEME, EVIDENCE, CONTEXT)
    assert "Smart compost bin and app" in messages[1]["content"]
    assert messages[1]["content"].index("PRODUCT CONTEXT") < messages[1]["content"].index("ROADMAP ITEM")
    assert "THIS product" in messages[0]["content"] and "out_of_scope" in messages[0]["content"]
    assert "Do not cite the same evidence for every story" in messages[0]["content"]


def test_a_prd_without_context_still_builds():
    brief = prd_logic.build_messages(ITEM, THEME, EVIDENCE)[1]["content"]
    assert brief.startswith("ROADMAP ITEM: Animal-proof lid") and "PRODUCT CONTEXT" not in brief


LONG = ("Sebab kita tahu dekat Kiki 12 ni mereka punya tempat sampah tu terbuka. Okay so waktu petang akan ada monyet. "
        "Akan ada anjing yang datang so bila esok pagi ni walaupun staff kita dah siap packing sampah tu dengan kemas dengan cantik lah "
        "bila mereka buang seperti ini tak ada apa lah tapi kebiasaannya waktu pagi saya akan dapat mesej daripada pemurusan Kiki 12 "
        "yang mengatakan sampah kami berterabu dan sebagainya. So, itu sabaran lah sebab esok pagi, staff saya kena balik.")


def test_a_short_quote_is_left_alone():
    assert prd_logic.short_quote("It times out.", 10, 23) == ("It times out.", 10, 23)


def test_a_long_quote_is_cut_to_whole_sentences_and_stays_an_exact_slice():
    source = "PREFIX " + LONG
    start = len("PREFIX ")
    text, s, e = prd_logic.short_quote(LONG, start, start + len(LONG))
    assert len(text) <= prd_logic.MAX_QUOTE and text.endswith(".") and s == start
    assert source[s:e] == text  # the offsets still point at exactly this text
    assert text == "Sebab kita tahu dekat Kiki 12 ni mereka punya tempat sampah tu terbuka. Okay so waktu petang akan ada monyet."


def test_a_long_quote_without_a_sentence_end_is_cut_at_a_word_with_an_ellipsis():
    words = " ".join(["sampah"] * 100)
    text, s, e = prd_logic.short_quote(words, 0, len(words))
    assert text.endswith("…") and len(text) <= prd_logic.MAX_QUOTE + 1
    assert words[s:e] == text[:-1]  # the shown text is exactly the source slice, plus the ellipsis
