"""The sample files the web app offers for download must actually go through the upload pipeline."""

from pathlib import Path

import pytest

from app.core import name_models
from app.core.language import detect_language
from app.ingestion import parsers, pipeline

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
FILES = sorted(p.name for p in SAMPLES.glob("orbit-*"))


def parse(name: str, **columns):
    data = (SAMPLES / name).read_bytes()
    return pipeline.parse_upload(data, name, parsers.detect_kind(name), **columns)


def test_the_pack_has_every_kind_of_source():
    assert [n for n in FILES if n.endswith((".txt", ".md"))] == [
        "orbit-agency-owner-notes.md", "orbit-interview-team-lead.txt", "orbit-temu-bual-bahasa-melayu.txt",
    ]
    assert [n for n in FILES if n.endswith(".csv")] == ["orbit-support-tickets.csv", "orbit-survey-answers.csv"]


@pytest.mark.parametrize("name", FILES)
def test_each_file_is_accepted_and_has_enough_text_to_analyse(name):
    items = parse(name)
    assert items and all(len(item.text) > 400 for item in items)


def test_the_tickets_split_into_the_three_default_customer_groups():
    items = parse("orbit-support-tickets.csv", segment_column="segment")
    assert {item.segment for item in items} == {"Enterprise", "Mid-Market", "Free"}
    assert all("Row " in item.text for item in items)  # the long message column was picked, not the id or subject


def test_the_survey_reads_the_answer_column_not_the_score():
    items = parse("orbit-survey-answers.csv", segment_column="segment")
    assert {item.segment for item in items} == {"Enterprise", "Mid-Market", "Free"}
    assert "notification" in " ".join(item.text for item in items).lower()


def test_the_malay_interview_is_sent_to_the_malay_name_model():
    # The detector cannot tell Malay from Indonesian and usually says "id"; both go to the Malay model.
    language = detect_language(parse("orbit-temu-bual-bahasa-melayu.txt")[0].text)
    assert language in name_models.MALAY_LANGUAGES


def test_the_english_interview_has_its_contact_details_removed_on_upload():
    raw = parse("orbit-interview-team-lead.txt")[0].text
    assert "jordan.reyes@example.com" in raw and "priya.nair@example.com" in raw  # they are in the file to be scrubbed
    prepared = pipeline.prepare(raw)
    assert "@example.com" not in prepared.text
    assert "345 6789" not in prepared.text
    assert prepared.pii_redacted
