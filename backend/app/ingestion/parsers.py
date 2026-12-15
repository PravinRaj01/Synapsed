"""Turn uploaded files into plain text. Images and scanned PDFs are read by Gemini (see ocr.py)."""

import csv
import io
import json
import re
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import PurePath

TEXT_EXT = {".txt", ".md", ".markdown"}
JSON_EXT = {".json"}
PDF_EXT = {".pdf"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".flac", ".ogg", ".aac"}
VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".avi"}
TABLE_EXT = {".csv", ".xlsx"}

MAX_TABLE_ROWS = 5000


class IngestError(ValueError):
    """A problem with the uploaded content that the user can act on."""


class ToolMissing(IngestError):
    """A tool or key needed for this file type (ffmpeg, the Gemini key) is not available."""


def detect_kind(filename: str) -> str:
    """text | json | pdf | image | audio | video | table"""
    ext = PurePath(filename).suffix.lower()
    for kind, exts in (
        ("text", TEXT_EXT), ("json", JSON_EXT), ("pdf", PDF_EXT), ("image", IMAGE_EXT),
        ("audio", AUDIO_EXT), ("video", VIDEO_EXT), ("table", TABLE_EXT),
    ):
        if ext in exts:
            return kind
    raise IngestError(f"Unsupported file type '{ext or filename}'")


def default_source_type(kind: str) -> str:
    return {"text": "transcript", "json": "transcript", "pdf": "pdf", "image": "ocr",
            "audio": "audio", "video": "video", "table": "survey"}[kind]


def decode_text(data: bytes) -> str:
    # UTF-16 only with a byte-order mark: without one, arbitrary Latin-1 bytes can
    # happen to decode as valid UTF-16 and come out as garbage.
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeError:
        return data.decode("latin-1")


def _json_strings(node, out: list[str]) -> None:
    if isinstance(node, str):
        if node.strip():
            out.append(node)
    elif isinstance(node, dict):
        # a chat/transcript turn like {"speaker": "...", "text": "..."}
        speaker = next((node[k] for k in ("speaker", "role", "author", "name") if isinstance(node.get(k), str)), None)
        body = next((node[k] for k in ("text", "content", "message", "body") if isinstance(node.get(k), str)), None)
        if body is not None:
            out.append(f"{speaker}: {body}" if speaker else body)
        else:
            for value in node.values():
                _json_strings(value, out)
    elif isinstance(node, list):
        for item in node:
            _json_strings(item, out)


def parse_json(data: bytes) -> str:
    try:
        parsed = json.loads(decode_text(data))
    except json.JSONDecodeError as exc:
        raise IngestError(f"Invalid JSON: {exc.msg}") from exc
    lines: list[str] = []
    _json_strings(parsed, lines)
    return "\n".join(lines)


def parse_pdf(data: bytes) -> str:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(io.BytesIO(data))
        pages = [(page.extract_text() or "") for page in reader.pages]
    except (PyPdfError, ValueError) as exc:
        raise IngestError(f"Could not read the PDF: {exc}") from exc
    text = "\n\n".join(p for p in pages if p.strip())
    if not text.strip():
        from app.ingestion import ocr

        return ocr.read_text(data, "application/pdf")  # no text layer: it is a scan
    return text


def parse_image(data: bytes, filename: str) -> str:
    from app.ingestion import ocr

    mime = ocr.MIME_BY_EXT.get(PurePath(filename).suffix.lower())
    if not mime:
        raise IngestError("Unsupported image type")
    return ocr.read_text(data, mime)


@dataclass
class TableGroup:
    segment: str | None  # value of the segment column, if one was chosen
    text: str  # "Row N: ..." lines, or "Row N (6 Jan 2025): ..." when a date column was chosen
    ticket_like: bool = False  # the file's columns look like a support ticket export


# Column names that only a helpdesk export has, and ones that are common there but could turn up elsewhere.
TICKET_COLUMNS = {"ticket", "ticket id", "ticket no", "ticket number", "ticket ref", "case id", "case number", "issue id"}
HELPDESK_COLUMNS = {"subject", "priority", "agent", "assignee", "assigned to", "requester", "channel", "resolution", "resolved at", "sla"}


def _words(header: str) -> str:
    return " ".join("".join(c if c.isalnum() else " " for c in header.lower()).split())


def looks_like_tickets(headers: list[str]) -> bool:
    """True when the header row reads like a support ticket export rather than survey answers.

    One ticket column (`ticket_id`, `Case number`...) is enough; otherwise it takes two helpdesk columns
    (`subject` and `priority`, say), because one of those alone also turns up in other exports.
    """
    names = {_words(h) for h in headers}
    if names & TICKET_COLUMNS:
        return True
    return len(names & HELPDESK_COLUMNS) >= 2


def _read_rows(data: bytes, filename: str) -> list[list[str]]:
    if PurePath(filename).suffix.lower() == ".csv":
        text = decode_text(data)
        try:
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        return [[c.strip() for c in row] for row in csv.reader(io.StringIO(text), dialect)]
    from openpyxl import load_workbook

    try:
        sheet = load_workbook(io.BytesIO(data), read_only=True, data_only=True).active
        return [["" if c is None else str(c).strip() for c in row] for row in sheet.iter_rows(values_only=True)]
    except Exception as exc:  # openpyxl raises many types for corrupt files
        raise IngestError(f"Could not read the spreadsheet: {exc}") from exc


def _pick_column(headers: list[str], wanted: str | None, rows: list[list[str]]) -> int:
    if wanted:
        lowered = [h.lower() for h in headers]
        if wanted.lower() not in lowered:
            raise IngestError(f"Column '{wanted}' not found. Columns: {', '.join(headers)}")
        return lowered.index(wanted.lower())
    sample = rows[:200]  # default: the column with the longest average text
    averages = [
        sum(len(r[i]) for r in sample if i < len(r)) / max(len(sample), 1) for i in range(len(headers))
    ]
    return max(range(len(headers)), key=lambda i: averages[i])


MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
# A row's label. The date is written in words, not as 2025-01-06: the phone-number scrubber takes "2 (2025-01-06" for a
# phone number. The label is found without "Row" too, because a name at the end of the row before can take the line
# break and "Row" with it when it is scrubbed.
_ROW_LABEL = re.compile(r"\b\d+ \((\d{1,2}) (%s) (\d{4})\): |\bRow \d+: " % "|".join(MONTHS))
_NUMERIC_DATE = re.compile(r"^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})")


def _day_first(values: list[str]) -> bool:
    """Whether "03/04/2025" in this column means 3 April: true unless only month-first reading works for some value."""
    firsts, seconds = [], []
    for value in values:
        m = _NUMERIC_DATE.match(value)
        if m:
            firsts.append(int(m[1]))
            seconds.append(int(m[2]))
    if any(f > 12 for f in firsts):
        return True
    return not any(s > 12 for s in seconds)


def parse_dates(values: list[str]) -> list[date | None]:
    """The date in each cell, or None where there is none. Day and month order is decided once for the column."""
    from dateutil import parser as date_parser

    day_first = _day_first(values)
    out: list[date | None] = []
    for value in values:
        value = value.strip()
        if not value or value.isdigit():  # a bare number is not a date (dateutil would read "12" as the 12th of this month)
            out.append(None)
            continue
        try:
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}([ T].*)?", value):  # ISO, and how a spreadsheet cell's datetime prints
                out.append(datetime.fromisoformat(value.replace("Z", "+00:00")).date())
            else:
                out.append(date_parser.parse(value, dayfirst=day_first, fuzzy=False).date())
        except (ValueError, OverflowError):
            out.append(None)
    return out


def row_label(number: int, day: date | None) -> str:
    return f"Row {number} ({day.day} {MONTHS[day.month - 1]} {day.year})" if day else f"Row {number}"


def row_date_at(text: str, offset: int) -> date | None:
    """The date of the table row that holds `offset`, when the rows were stored with one ("Row 4 (14 Mar 2025): ...")."""
    last = None
    for last in _ROW_LABEL.finditer(text, 0, offset):
        pass
    if last is None or last[1] is None:
        return None
    try:
        return date(int(last[3]), MONTHS.index(last[2]) + 1, int(last[1]))
    except ValueError:
        return None


def parse_table(
    data: bytes, filename: str, text_column: str | None = None, segment_column: str | None = None,
    date_column: str | None = None,
) -> list[TableGroup]:
    """Survey or ticket export -> one group per segment value (or one group overall)."""
    rows = [r for r in _read_rows(data, filename) if any(r)]
    if len(rows) < 2:
        raise IngestError("The file needs a header row and at least one data row")
    headers, body = rows[0], rows[1:MAX_TABLE_ROWS + 1]
    text_idx = _pick_column(headers, text_column, body)
    seg_idx = _pick_column(headers, segment_column, body) if segment_column else None
    dates: list[date | None] = [None] * len(body)
    if date_column:
        date_idx = _pick_column(headers, date_column, body)
        dates = parse_dates([row[date_idx] if date_idx < len(row) else "" for row in body])
        if not any(dates):
            raise IngestError(f"Column '{headers[date_idx]}' has no dates that could be read")

    groups: dict[str | None, list[str]] = {}
    for number, (row, day) in enumerate(zip(body, dates), start=2):
        text = row[text_idx] if text_idx < len(row) else ""
        if not text:
            continue
        segment = (row[seg_idx] if seg_idx is not None and seg_idx < len(row) else "") or None
        groups.setdefault(segment, []).append(f"{row_label(number, day)}: {text}")
    if not groups:
        raise IngestError(f"Column '{headers[text_idx]}' has no text")
    tickets = looks_like_tickets(headers)
    return [TableGroup(segment, "\n".join(lines), tickets) for segment, lines in groups.items()]
