"""CSV parsing and validation for survey imports.

Pure: this module takes bytes and returns validated rows or raises. It touches
no database and logs nothing — in particular it **never logs response text**,
which is the whole reason parsing lives apart from the service layer.

Every limit is enforced here rather than at the database, so a bad upload is
rejected with a precise, safe message before a single row is written.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass

MAX_FILE_BYTES = 1 * 1024 * 1024
MIN_RESPONSES = 1
MAX_RESPONSES = 200
MAX_RESPONSE_CHARS = 2000
MAX_SEGMENT_CHARS = 120
MAX_FILENAME_CHARS = 255

REQUIRED_COLUMN = "response"
OPTIONAL_COLUMN = "segment"

# A leading =, +, -, or @ makes a cell executable in Excel and Sheets. Values
# are stored verbatim (they are data, not formulas) but are prefixed with an
# apostrophe on the way in so a future CSV export cannot become an injection
# vector. Nothing in this application ever evaluates a cell.
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


class CsvImportError(ValueError):
    """A validation failure with a message that is safe to return verbatim.

    Messages describe *structure* — a missing header, a row number, a length —
    and never quote response content.
    """


@dataclass(frozen=True)
class ParsedResponse:
    """One validated row, ready to persist."""

    source_row: int
    response_text: str
    segment_label: str | None


def sanitize_filename(raw: str | None) -> str:
    """Reduce an uploaded filename to a safe basename for display.

    Strips every directory component, so `../../etc/passwd` is stored as
    `passwd` and a Windows path is handled too. The result is display-only —
    nothing reads a file by this name.
    """
    candidate = (raw or "").strip().replace("\\", "/")
    basename = candidate.rsplit("/", 1)[-1]
    basename = "".join(ch for ch in basename if ch.isprintable() and ch not in '<>:"|?*')
    basename = basename.strip(". ")
    return (basename or "upload.csv")[:MAX_FILENAME_CHARS]


def _neutralise_formula(value: str) -> str:
    return f"'{value}" if value.startswith(_FORMULA_PREFIXES) else value


def parse_survey_csv(raw: bytes) -> list[ParsedResponse]:
    """Validate an uploaded CSV and return its rows.

    Raises:
        CsvImportError: on any structural or limit violation. The message is
            safe to return to a client and never contains response text.
    """
    if not raw:
        raise CsvImportError("The uploaded file is empty.")
    if len(raw) > MAX_FILE_BYTES:
        raise CsvImportError(f"The file is larger than the {MAX_FILE_BYTES // 1024} KB limit.")
    if b"\x00" in raw:
        raise CsvImportError("The file contains NUL bytes and is not valid CSV text.")

    try:
        # utf-8-sig transparently consumes a BOM if one is present.
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise CsvImportError("The file is not valid UTF-8 text.") from None

    try:
        reader = csv.reader(io.StringIO(text, newline=""))
        rows = list(reader)
    except csv.Error:
        raise CsvImportError("The file could not be parsed as CSV.") from None

    if not rows:
        raise CsvImportError("The file contains no rows.")

    header = [column.strip().lower().lstrip("﻿") for column in rows[0]]
    if REQUIRED_COLUMN not in header:
        raise CsvImportError("The CSV must have a 'response' column.")
    if header.count(REQUIRED_COLUMN) > 1:
        raise CsvImportError("The CSV has more than one 'response' column.")
    if header.count(OPTIONAL_COLUMN) > 1:
        raise CsvImportError("The CSV has more than one 'segment' column.")

    response_index = header.index(REQUIRED_COLUMN)
    segment_index = header.index(OPTIONAL_COLUMN) if OPTIONAL_COLUMN in header else None

    parsed: list[ParsedResponse] = []
    for offset, row in enumerate(rows[1:], start=1):
        # A *wholly* empty line — no cells, or only empty cells — is trailing
        # newline noise, not a row. A line containing whitespace is different:
        # someone typed spaces into a response, and silently dropping it would
        # quietly change every downstream count. That falls through to the
        # blank-response rejection below.
        if not any(cell for cell in row):
            continue

        if response_index >= len(row):
            raise CsvImportError(f"Row {offset} has no 'response' value.")

        response_text = row[response_index].strip()
        if not response_text:
            raise CsvImportError(f"Row {offset} has a blank 'response' value.")
        if len(response_text) > MAX_RESPONSE_CHARS:
            raise CsvImportError(
                f"Row {offset} exceeds the {MAX_RESPONSE_CHARS}-character response limit."
            )

        segment_label: str | None = None
        if segment_index is not None and segment_index < len(row):
            segment_label = row[segment_index].strip() or None
            if segment_label and len(segment_label) > MAX_SEGMENT_CHARS:
                raise CsvImportError(
                    f"Row {offset} exceeds the {MAX_SEGMENT_CHARS}-character segment limit."
                )

        # Duplicate response text is explicitly allowed: two synthetic
        # respondents may legitimately answer identically, and deduplicating
        # would silently distort every downstream count.
        parsed.append(
            ParsedResponse(
                source_row=offset,
                response_text=_neutralise_formula(response_text),
                segment_label=_neutralise_formula(segment_label) if segment_label else None,
            )
        )

        if len(parsed) > MAX_RESPONSES:
            raise CsvImportError(f"The CSV has more than the {MAX_RESPONSES}-response limit.")

    if len(parsed) < MIN_RESPONSES:
        raise CsvImportError("The CSV contains no usable responses.")

    return parsed
