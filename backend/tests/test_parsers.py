import io
import json
from datetime import date
from types import SimpleNamespace

import pytest
from openpyxl import Workbook

from app.ingestion import ocr, parsers
from app.ingestion.parsers import IngestError, ToolMissing
from app.ingestion.pipeline import prepare, resolve_source_type


def test_detect_kind():
    assert parsers.detect_kind("Interview 3.TXT") == "text"
    assert parsers.detect_kind("calls.mp4") == "video"
    assert parsers.detect_kind("scan.JPG") == "image"
    assert parsers.detect_kind("survey.xlsx") == "table"
    with pytest.raises(IngestError):
        parsers.detect_kind("archive.zip")


def test_decode_text_handles_bom_and_latin1():
    assert parsers.decode_text("﻿hello".encode("utf-8")) == "hello"
    assert parsers.decode_text("café".encode("latin-1")) == "café"
    assert parsers.decode_text("héllo wörld".encode("utf-16")) == "héllo wörld"


def test_json_transcript_turns_and_plain_strings():
    data = json.dumps({"turns": [
        {"speaker": "PM", "text": "What slows you down?"},
        {"speaker": "User", "text": "The export is painfully slow."},
    ], "notes": ["Follow up on billing"]}).encode()
    assert parsers.parse_json(data).splitlines() == [
        "PM: What slows you down?", "User: The export is painfully slow.", "Follow up on billing",
    ]


def test_invalid_json_is_a_user_error():
    with pytest.raises(IngestError):
        parsers.parse_json(b"{not json")


def minimal_pdf(text: str) -> bytes:
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R "
        "/Resources << /Font << /F1 5 0 R >> >> >>",
        None,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    stream = f"BT /F1 12 Tf 10 50 Td ({text}) Tj ET"
    objects[3] = f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream"
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offsets).encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def test_pdf_text_extraction():
    assert "checkout is slow" in parsers.parse_pdf(minimal_pdf("The checkout is slow"))


def test_pdf_without_text_is_read_by_gemini(monkeypatch):
    blank = minimal_pdf("").replace(b"BT /F1 12 Tf 10 50 Td () Tj ET", b"")
    calls = []
    monkeypatch.setattr(ocr, "read_text", lambda data, mime: calls.append(mime) or "scanned words")
    assert parsers.parse_pdf(blank) == "scanned words"
    assert calls == ["application/pdf"]


def test_garbage_pdf_is_a_user_error():
    with pytest.raises(IngestError):
        parsers.parse_pdf(b"definitely not a pdf")


CSV = (
    "id,plan,comment\n"
    "1,Enterprise,The export is painfully slow\n"
    "2,Free,I cannot find the settings page\n"
    "3,Enterprise,SSO login keeps failing\n"
    "4,Free,\n"
).encode()


def test_csv_auto_detects_the_text_column_and_groups_by_segment():
    groups = {g.segment: g.text for g in parsers.parse_table(CSV, "survey.csv", None, "plan")}
    assert set(groups) == {"Enterprise", "Free"}
    assert groups["Enterprise"].splitlines() == [
        "Row 2: The export is painfully slow", "Row 4: SSO login keeps failing",
    ]
    assert groups["Free"] == "Row 3: I cannot find the settings page"  # the empty row is skipped


def test_csv_without_segment_column_is_one_group():
    groups = parsers.parse_table(CSV, "survey.csv", "comment")
    assert len(groups) == 1 and groups[0].segment is None and groups[0].text.count("Row ") == 3


def test_csv_semicolon_delimiter():
    data = b"id;feedback\n1;Too many clicks to export\n2;Love the new layout\n"
    assert len(parsers.parse_table(data, "x.csv", "feedback")[0].text.splitlines()) == 2


def test_unknown_column_lists_the_available_ones():
    with pytest.raises(IngestError, match="comment"):
        parsers.parse_table(CSV, "survey.csv", "nope")


def test_xlsx_survey():
    wb = Workbook()
    ws = wb.active
    ws.append(["tier", "response"])
    ws.append(["Enterprise", "Reports time out on large accounts"])
    ws.append(["Free", "Onboarding was confusing"])
    buf = io.BytesIO()
    wb.save(buf)
    groups = parsers.parse_table(buf.getvalue(), "s.xlsx", "response", "tier")
    assert {g.segment for g in groups} == {"Enterprise", "Free"}


def test_table_needs_data_rows():
    with pytest.raises(IngestError):
        parsers.parse_table(b"only,a,header\n", "x.csv")


def test_dates_read_in_every_common_form_and_numbers_are_not_dates():
    assert parsers.parse_dates(["2025-01-06", "2025-01-06 14:30:00", "6 Jan 2025", "January 7, 2025", "12", "", "soon"]) == [
        date(2025, 1, 6), date(2025, 1, 6), date(2025, 1, 6), date(2025, 1, 7), None, None, None,
    ]


def test_day_and_month_order_is_decided_for_the_whole_column():
    assert parsers.parse_dates(["03/04/2025", "25/04/2025"]) == [date(2025, 4, 3), date(2025, 4, 25)]  # 25 cannot be a month
    assert parsers.parse_dates(["03/04/2025", "04/25/2025"]) == [date(2025, 3, 4), date(2025, 4, 25)]  # so read month first


DATED = (
    "when,plan,comment\n"
    "2025-01-06,Free,The export is painfully slow\n"
    "not yet,Free,Search misses old tickets\n"
    "2025-02-14,Free,SSO login keeps failing\n"
).encode()


def test_a_date_column_puts_each_row_s_date_in_its_label():
    text = parsers.parse_table(DATED, "survey.csv", "comment", None, "when")[0].text
    assert text.splitlines() == [
        "Row 2 (6 Jan 2025): The export is painfully slow",
        "Row 3: Search misses old tickets",
        "Row 4 (14 Feb 2025): SSO login keeps failing",
    ]
    assert parsers.row_date_at(text, text.index("painfully")) == date(2025, 1, 6)
    assert parsers.row_date_at(text, text.index("Search")) is None  # an undated row does not take the row before's date
    assert parsers.row_date_at(text, text.index("SSO")) == date(2025, 2, 14)
    assert parsers.row_date_at("No labels here", 5) is None


def test_a_row_date_is_still_found_when_scrubbing_took_the_line_break():
    text = "Row 2 (6 Jan 2025): Ask <PERSON>3 (14 Feb 2025): SSO login keeps failing"
    assert parsers.row_date_at(text, text.index("SSO")) == date(2025, 2, 14)


def test_a_date_column_with_no_dates_is_a_user_error():
    with pytest.raises(IngestError, match="'plan' has no dates"):
        parsers.parse_table(DATED, "survey.csv", "comment", None, "plan")


def test_image_is_sent_to_gemini_with_its_mime_type(monkeypatch):
    calls = []
    monkeypatch.setattr(ocr, "read_text", lambda data, mime: calls.append((data, mime)) or "Checkout is slow")
    assert parsers.parse_image(b"bytes", "Scan.JPG") == "Checkout is slow"
    assert calls == [(b"bytes", "image/jpeg")]


def test_unknown_image_type_is_rejected():
    with pytest.raises(IngestError):
        parsers.parse_image(b"x", "scan.gif")


def fake_gemini(monkeypatch, reply=None, error=None, key="k"):
    sent = {}

    class Models:
        def generate_content(self, **kwargs):
            sent.update(kwargs)
            if error:
                raise error
            return SimpleNamespace(text=reply)

    monkeypatch.setattr(ocr, "get_settings", lambda: SimpleNamespace(google_api_key=key, gemini_model="m"))
    monkeypatch.setattr(ocr, "_client", lambda: SimpleNamespace(models=Models()))
    return sent


def test_gemini_reply_is_returned_trimmed(monkeypatch):
    sent = fake_gemini(monkeypatch, reply="  Hello Selamat pagi  ")
    assert ocr.read_text(b"img", "image/png") == "Hello Selamat pagi"
    assert sent["model"] == "m" and ocr.PROMPT in sent["contents"]


@pytest.mark.parametrize("reply", ["", "   ", None, "NO_TEXT"])
def test_empty_gemini_reply_means_no_text(monkeypatch, reply):
    fake_gemini(monkeypatch, reply=reply)
    with pytest.raises(IngestError, match="No text"):
        ocr.read_text(b"img", "image/png")


def test_missing_google_key_is_a_tool_error(monkeypatch):
    fake_gemini(monkeypatch, reply="x", key="")
    with pytest.raises(ToolMissing):
        ocr.read_text(b"img", "image/png")


def test_oversized_file_is_refused_before_calling_gemini(monkeypatch):
    sent = fake_gemini(monkeypatch, reply="x")
    with pytest.raises(IngestError, match="too large"):
        ocr.read_text(b"x" * (ocr.INLINE_LIMIT + 1), "application/pdf")
    assert not sent


def test_gemini_errors_become_user_messages(monkeypatch):
    from google.genai import errors

    fake_gemini(monkeypatch, error=errors.ClientError(400, {"error": {"message": "bad"}}))
    with pytest.raises(IngestError, match="could not read"):
        ocr.read_text(b"img", "image/png")
    fake_gemini(monkeypatch, error=errors.ServerError(503, {"error": {"message": "down"}}))
    with pytest.raises(IngestError, match="unavailable"):
        ocr.read_text(b"img", "image/png")

def test_prepare_scrubs_hashes_and_tags_language():
    prepared = prepare("Contact jane.doe@example.com   about the   billing page being slow for our team.")
    assert "jane.doe@example.com" not in prepared.text and prepared.pii_redacted
    assert prepared.language == "en"
    assert prepared.hash == prepare("contact jane.doe@example.com about the billing page being slow for our team.").hash


def test_prepare_rejects_empty_text():
    with pytest.raises(IngestError):
        prepare("  \n\x00 ")


def test_source_type_relabelling_rules():
    assert resolve_source_type("text", None) == "transcript"
    assert resolve_source_type("table", "ticket") == "ticket"
    assert resolve_source_type("audio", None) == "audio"
    with pytest.raises(IngestError):
        resolve_source_type("audio", "survey")
    with pytest.raises(IngestError):
        resolve_source_type("table", "transcript")


@pytest.mark.parametrize("headers, tickets", [
    (["ticket_id", "segment", "created", "subject", "message"], True),  # a ticket column is enough
    (["Case Number", "Description"], True),
    (["Subject", "Priority", "Body"], True),  # two helpdesk columns
    (["respondent", "segment", "score", "what_should_we_fix_first"], False),
    (["subject", "comment"], False),  # one helpdesk column alone could be anything
    (["how was your ticket handled?", "score"], False),  # a question that mentions tickets is still a survey
])
def test_ticket_exports_are_told_apart_from_surveys(headers, tickets):
    assert parsers.looks_like_tickets(headers) is tickets


TICKETS_CSV = b"ticket_id,segment,subject,message\nT-1,Free,Login,The login page times out\nT-2,Pro,Export,Export fails on big files\n"


def test_a_ticket_spreadsheet_left_on_detect_is_a_ticket():
    from app.ingestion.pipeline import parse_upload
    items = parse_upload(TICKETS_CSV, "t.csv", "table", None, "segment")
    assert len(items) == 2 and all(i.ticket_like for i in items)
    assert resolve_source_type("table", None, items) == "ticket"
    assert resolve_source_type("table", "survey", items) == "survey"  # a type chosen by hand wins
    survey = parse_upload(CSV, "survey.csv", "table", "comment")
    assert resolve_source_type("table", None, survey) == "survey"


def fake_groq(monkeypatch, reply="hello there", key="k"):
    from app.ingestion import transcribe as tr

    sent = {}

    class Transcriptions:
        def create(self, **kwargs):
            sent.update(kwargs)
            return reply

    monkeypatch.setattr(tr, "get_settings", lambda: SimpleNamespace(groq_api_key=key, groq_model_whisper="w"))
    monkeypatch.setattr(tr, "Groq", lambda api_key: SimpleNamespace(audio=SimpleNamespace(transcriptions=Transcriptions())))
    return tr, sent


@pytest.mark.parametrize("name", ["call.mp3", "demo.MP4", "rec.webm", "voice.m4a"])
def test_audio_and_video_go_straight_to_whisper(monkeypatch, name):
    tr, sent = fake_groq(monkeypatch, reply="  hello there  ")
    assert tr.transcribe(b"media", name) == "hello there"
    assert sent["file"] == (name, b"media") and sent["model"] == "w"


@pytest.mark.parametrize("name", ["clip.mkv", "clip.avi", "voice.aac"])
def test_formats_whisper_does_not_take_are_explained(monkeypatch, name):
    tr, sent = fake_groq(monkeypatch)
    with pytest.raises(IngestError, match="Convert"):
        tr.transcribe(b"media", name)
    assert not sent


def test_recordings_over_the_limit_are_refused_before_upload(monkeypatch):
    tr, sent = fake_groq(monkeypatch)
    with pytest.raises(IngestError, match="over 24 MB"):
        tr.transcribe(b"x" * (tr.SEND_LIMIT + 1), "long.mp3")
    assert not sent


def test_silence_and_a_missing_key_are_clear_errors(monkeypatch):
    tr, _ = fake_groq(monkeypatch, reply="   ")
    with pytest.raises(IngestError, match="No speech"):
        tr.transcribe(b"media", "quiet.wav")
    tr, _ = fake_groq(monkeypatch, key="")
    with pytest.raises(ToolMissing):
        tr.transcribe(b"media", "call.wav")


def test_mov_is_sent_under_the_mp4_name(monkeypatch):
    tr, sent = fake_groq(monkeypatch)
    tr.transcribe(b"media", "Clip 1.MOV")
    assert sent["file"] == ("Clip 1.mp4", b"media")
