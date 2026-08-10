"""Tests for CSV parsing and validation.

Pure and offline: the parser takes bytes and returns rows or raises. Every
message it produces describes *structure* — a header, a row number, a limit —
and these tests pin that it never quotes response content.
"""

from __future__ import annotations

import pytest

from app.survey.csv_import import (
    MAX_FILE_BYTES,
    MAX_RESPONSE_CHARS,
    MAX_RESPONSES,
    MAX_SEGMENT_CHARS,
    CsvImportError,
    parse_survey_csv,
    sanitize_filename,
)


def csv_bytes(*lines: str) -> bytes:
    return ("\n".join(lines) + "\n").encode("utf-8")


class TestValidImports:
    def test_response_only_csv(self) -> None:
        rows = parse_survey_csv(csv_bytes("response", "The crossings feel safer", "Still unclear"))
        assert [r.source_row for r in rows] == [1, 2]
        assert rows[0].response_text == "The crossings feel safer"
        assert rows[0].segment_label is None

    def test_optional_segment_column(self) -> None:
        rows = parse_survey_csv(
            csv_bytes("response,segment", "Feels safer,Riders", "Still unclear,Parents")
        )
        assert [r.segment_label for r in rows] == ["Riders", "Parents"]

    def test_headers_are_case_and_space_normalised(self) -> None:
        rows = parse_survey_csv(csv_bytes(" Response , SEGMENT ", "Feels safer,Riders"))
        assert rows[0].segment_label == "Riders"

    def test_utf8_bom_is_consumed(self) -> None:
        raw = "\ufeffresponse\nFeels safer\n".encode()
        rows = parse_survey_csv(raw)
        assert len(rows) == 1
        assert rows[0].response_text == "Feels safer"

    def test_duplicate_response_text_is_allowed(self) -> None:
        """Two synthetic respondents may legitimately answer identically.

        Deduplicating would silently distort every downstream count.
        """
        rows = parse_survey_csv(csv_bytes("response", "Feels safer", "Feels safer"))
        assert len(rows) == 2
        assert rows[0].response_text == rows[1].response_text

    def test_truly_empty_trailing_lines_are_ignored(self) -> None:
        """Trailing newlines are file noise, not rows."""
        rows = parse_survey_csv(csv_bytes("response", "Feels safer", "", ""))
        assert len(rows) == 1

    def test_a_whitespace_only_row_is_rejected_not_silently_dropped(self) -> None:
        """Dropping it would quietly change every downstream count."""
        with pytest.raises(CsvImportError, match="blank 'response' value"):
            parse_survey_csv(csv_bytes("response", "Feels safer", "   "))

    def test_exactly_200_responses_is_accepted(self) -> None:
        rows = parse_survey_csv(
            csv_bytes("response", *[f"Synthetic response {i}" for i in range(MAX_RESPONSES)])
        )
        assert len(rows) == MAX_RESPONSES

    def test_maximum_length_response_is_accepted(self) -> None:
        rows = parse_survey_csv(csv_bytes("response", "x" * MAX_RESPONSE_CHARS))
        assert len(rows[0].response_text) == MAX_RESPONSE_CHARS


class TestRejections:
    def test_missing_response_header(self) -> None:
        with pytest.raises(CsvImportError, match="must have a 'response' column"):
            parse_survey_csv(csv_bytes("segment", "Riders"))

    def test_duplicate_response_header(self) -> None:
        with pytest.raises(CsvImportError, match="more than one 'response' column"):
            parse_survey_csv(csv_bytes("response,response", "a,b"))

    def test_duplicate_segment_header(self) -> None:
        with pytest.raises(CsvImportError, match="more than one 'segment' column"):
            parse_survey_csv(csv_bytes("response,segment,segment", "a,b,c"))

    def test_blank_response_value(self) -> None:
        with pytest.raises(CsvImportError, match="Row 2 has a blank 'response' value"):
            parse_survey_csv(csv_bytes("response", "Feels safer", "   "))

    def test_response_over_the_character_limit(self) -> None:
        with pytest.raises(CsvImportError, match=f"{MAX_RESPONSE_CHARS}-character response limit"):
            parse_survey_csv(csv_bytes("response", "x" * (MAX_RESPONSE_CHARS + 1)))

    def test_segment_over_the_character_limit(self) -> None:
        with pytest.raises(CsvImportError, match=f"{MAX_SEGMENT_CHARS}-character segment limit"):
            parse_survey_csv(csv_bytes("response,segment", f"ok,{'x' * (MAX_SEGMENT_CHARS + 1)}"))

    def test_201_responses_is_rejected(self) -> None:
        with pytest.raises(CsvImportError, match=f"{MAX_RESPONSES}-response limit"):
            parse_survey_csv(
                csv_bytes("response", *[f"Synthetic {i}" for i in range(MAX_RESPONSES + 1)])
            )

    def test_oversized_file(self) -> None:
        with pytest.raises(CsvImportError, match="larger than"):
            parse_survey_csv(b"response\n" + b"x" * (MAX_FILE_BYTES + 1))

    def test_nul_bytes(self) -> None:
        with pytest.raises(CsvImportError, match="NUL bytes"):
            parse_survey_csv(b"response\nok\x00\n")

    def test_non_utf8_bytes(self) -> None:
        with pytest.raises(CsvImportError, match="not valid UTF-8"):
            parse_survey_csv(b"response\n\xff\xfe\n")

    def test_empty_file(self) -> None:
        with pytest.raises(CsvImportError, match="empty"):
            parse_survey_csv(b"")

    def test_header_only_file(self) -> None:
        with pytest.raises(CsvImportError, match="no usable responses"):
            parse_survey_csv(csv_bytes("response"))

    def test_error_messages_never_quote_response_text(self) -> None:
        """Structure only. A parser error must not echo the row's content."""
        secret = "SYNTHETIC-CONTENT-MUST-NOT-APPEAR"
        with pytest.raises(CsvImportError) as raised:
            parse_survey_csv(csv_bytes("response", secret, "   "))
        assert secret not in str(raised.value)


class TestFormulaNeutralisation:
    @pytest.mark.parametrize("prefix", ["=", "+", "-", "@"])
    def test_leading_formula_characters_are_neutralised(self, prefix: str) -> None:
        """Stored verbatim as data, but prefixed so a future CSV export cannot
        become a spreadsheet-injection vector. Nothing here ever evaluates it."""
        rows = parse_survey_csv(csv_bytes("response", f"{prefix}cmd(1)"))
        assert rows[0].response_text.startswith("'")
        assert f"{prefix}cmd(1)" in rows[0].response_text

    def test_ordinary_text_is_untouched(self) -> None:
        rows = parse_survey_csv(csv_bytes("response", "The crossings feel safer"))
        assert rows[0].response_text == "The crossings feel safer"


class TestFilenameSanitisation:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("../../etc/passwd", "passwd"),
            ("/absolute/path/survey.csv", "survey.csv"),
            ("C:\\Users\\me\\survey.csv", "survey.csv"),
            ("plain.csv", "plain.csv"),
            (None, "upload.csv"),
            ("", "upload.csv"),
            ("...", "upload.csv"),
        ],
    )
    def test_only_a_safe_basename_survives(self, raw: str | None, expected: str) -> None:
        assert sanitize_filename(raw) == expected

    def test_length_is_bounded(self) -> None:
        assert len(sanitize_filename("x" * 500)) <= 255
