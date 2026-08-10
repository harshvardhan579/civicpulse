"""Generate synthetic CSV fixtures for manual acceptance testing.

Usage::

    docker compose exec backend python -m app.scripts.generate_qa_fixtures

Writes into ``artifacts/manual-qa/`` — an ignored directory — together with a
``manifest.json`` describing every file: its size, its response count, whether
the backend should accept or reject it, and for the valid ones the sentiment
distribution the deterministic fake analyzer will produce.

**The expected distributions are not hand-written.** This script imports
:class:`FakeSentimentAnalyzer` and runs it, and validates every fixture through
the real :func:`parse_survey_csv`, so the manifest cannot drift from the
application. A second, inconsistent copy of either rule would be worse than no
manifest at all.

The output is deliberately not committed: it is regenerated on demand, it
includes a file that deliberately exceeds the 1 MB upload limit, and a
committed copy could silently disagree with the code that produced it.

Every response is invented. There are no real people, contact details,
political records, or personal information anywhere in the generated text.
"""

from __future__ import annotations

import json
import logging
import sys
from dataclasses import dataclass
from pathlib import Path

from app.survey.csv_import import (
    MAX_FILE_BYTES,
    MAX_RESPONSE_CHARS,
    MAX_RESPONSES,
    CsvImportError,
    parse_survey_csv,
)
from app.survey.fake_analyzer import FakeSentimentAnalyzer

logger = logging.getLogger(__name__)

OUTPUT_DIR = Path("/app/artifacts/manual-qa")

SEGMENTS = ("Parents", "Commuters", "Neighbours", "Local businesses")

# Synthetic civic feedback. Each line carries a cue word the fake analyzer
# recognises, so the labels follow its documented rule rather than its SHA-256
# fallback and the manifest is checkable by eye.
POSITIVE = (
    "The new crossing guards have made the morning walk much safer.",
    "The painted crosswalks are a welcome improvement for our street.",
    "Thanks for the clear signage at the corner by the school.",
    "I appreciate how much better the lighting is on that stretch now.",
    "The revised plan looks good and the timeline is clear.",
)
NEUTRAL = (
    "Unclear when the resurfacing work is due to begin.",
    "I have a question about how the phases were ordered.",
    "Maybe the second phase could follow the first more closely.",
    "Unsure how the crossing times were chosen.",
    "It depends how the budget is split between the two routes.",
)
NEGATIVE = (
    "The detours have been frustrating and poorly explained.",
    "Communication has been poor and our questions were ignored.",
    "The delayed start has been confusing for everyone on the route.",
    "This feels like a waste of a construction season.",
    "The temporary crossing is unsafe at school pick-up time.",
)

# Quoted commas, an apostrophe, and safe non-ASCII, to prove the parser handles
# them. Nothing here identifies anyone.
UNICODE_ROWS = (
    ("The café crossing, which we use daily, feels safer now.", "Parents"),
    ("It's unclear when the resurfacing starts — maybe the spring?", "Commuters"),
    ('"Slow down" signs would be a welcome addition, in our view.', "Neighbours"),
    ("The naïve assumption that everyone drives is frustrating.", "Local businesses"),
    (
        "Señor Álvarez’s bakery — a fictional shop — sees more foot traffic now, which is good.",
        "Local businesses",
    ),
)


@dataclass
class Fixture:
    """One generated file and what the application should make of it."""

    filename: str
    body: bytes
    expected: str  # "valid" | "invalid"
    reason: str
    commit: bool = False


def _csv(rows: list[tuple[str, str | None]], *, header: str = "response,segment") -> bytes:
    """Serialise rows, quoting every field so commas and quotes survive."""
    lines = [header]
    for text, segment in rows:
        escaped = text.replace('"', '""')
        if segment is None:
            lines.append(f'"{escaped}"')
        else:
            lines.append(f'"{escaped}","{segment}"')
    return ("\n".join(lines) + "\n").encode("utf-8")


def _mixed_rows(count: int) -> list[tuple[str, str | None]]:
    """`count` rows cycling positive / neutral / negative across four segments.

    Deterministic: the same count always produces the same file, so a manual
    tester and this manifest never disagree about what should appear.
    """
    pools = (POSITIVE, NEUTRAL, NEGATIVE)
    rows: list[tuple[str, str | None]] = []
    for index in range(count):
        pool = pools[index % 3]
        text = pool[(index // 3) % len(pool)]
        # A stable suffix keeps every row distinct without changing its cue
        # word, so counts stay easy to reason about.
        rows.append((f"{text} (synthetic response {index + 1})", SEGMENTS[index % len(SEGMENTS)]))
    return rows


def build_fixtures() -> list[Fixture]:
    return [
        Fixture(
            "valid-30-mixed.csv",
            _csv(_mixed_rows(30)),
            "valid",
            "30 responses, four segments — crosses the UI's initial 25-response display boundary",
        ),
        Fixture(
            "valid-200-boundary.csv",
            _csv(_mixed_rows(MAX_RESPONSES)),
            "valid",
            f"exactly the {MAX_RESPONSES}-response maximum, still under the size limit",
        ),
        Fixture(
            "valid-response-only.csv",
            _csv([(text, None) for text, _ in _mixed_rows(9)], header="response"),
            "valid",
            "no segment column — proves the segment column is optional",
        ),
        Fixture(
            "valid-quoted-unicode.csv",
            _csv(list(UNICODE_ROWS)),
            "valid",
            "quoted commas, apostrophes, curly quotes, and accented characters",
        ),
        Fixture(
            "invalid-201-responses.csv",
            _csv(_mixed_rows(MAX_RESPONSES + 1)),
            "invalid",
            f"The CSV has more than the {MAX_RESPONSES}-response limit.",
        ),
        Fixture(
            "invalid-missing-response-column.csv",
            _csv([(text, seg) for text, seg in _mixed_rows(5)], header="comment,segment"),
            "invalid",
            "The CSV must have a 'response' column.",
        ),
        Fixture(
            "invalid-zero-responses.csv",
            b"response,segment\n",
            "invalid",
            "The CSV contains no usable responses.",
        ),
        Fixture(
            "invalid-over-size-limit.csv",
            # One row over the byte limit. Never committed: it is ~1 MB.
            _csv([("x" * (MAX_RESPONSE_CHARS - 1), "Parents")] * 700),
            "invalid",
            f"The file is larger than the {MAX_FILE_BYTES // 1024} KB limit.",
        ),
        Fixture(
            "invalid-file-type.txt",
            b"This is a plain text file, not a CSV.\nThe import dialog rejects it client-side.\n",
            "invalid",
            "Choose a .csv file. (rejected in the browser, before any upload)",
        ),
    ]


def _describe(fixture: Fixture) -> dict:
    """Validate through the real parser and classify with the real fake analyzer."""
    entry: dict = {
        "filename": fixture.filename,
        "bytes": len(fixture.body),
        "expected_result": fixture.expected,
        "expected_reason": fixture.reason,
        "committed": fixture.commit,
    }

    if fixture.filename.endswith(".txt"):
        entry["responses"] = None
        entry["segments"] = []
        entry["note"] = "Not a CSV; never reaches the backend parser."
        return entry

    try:
        rows = parse_survey_csv(fixture.body)
    except CsvImportError as error:
        entry["responses"] = None
        entry["segments"] = []
        entry["actual_result"] = "invalid"
        entry["actual_reason"] = str(error)
        return entry

    entry["responses"] = len(rows)
    entry["segments"] = sorted({row.segment_label for row in rows if row.segment_label})
    entry["actual_result"] = "valid"
    entry["actual_reason"] = ""

    predictions = FakeSentimentAnalyzer().classify([row.response_text for row in rows])
    counts = {"positive": 0, "neutral": 0, "negative": 0}
    for prediction in predictions:
        counts[prediction.label.value] += 1
    total = len(predictions)
    entry["expected_fake_distribution"] = {
        **counts,
        "positive_pct": round(counts["positive"] / total * 100, 1),
        "neutral_pct": round(counts["neutral"] / total * 100, 1),
        "negative_pct": round(counts["negative"] / total * 100, 1),
    }
    return entry


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    manifest = []
    mismatches = []
    for fixture in build_fixtures():
        path = OUTPUT_DIR / fixture.filename
        path.write_bytes(fixture.body)
        entry = _describe(fixture)
        manifest.append(entry)

        actual = entry.get("actual_result")
        if actual is not None and actual != fixture.expected:
            mismatches.append(
                f"{fixture.filename}: expected {fixture.expected}, parser said {actual}"
            )

        logger.info(
            "%-38s %8d bytes  %-8s  %s",
            fixture.filename,
            entry["bytes"],
            entry["expected_result"],
            entry.get("expected_fake_distribution")
            or entry.get("actual_reason")
            or entry.get("note", ""),
        )

    (OUTPUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    logger.info("\nWrote %d fixtures and manifest.json to %s", len(manifest), OUTPUT_DIR)

    if mismatches:
        # A fixture that does not behave as documented is worse than no fixture.
        for line in mismatches:
            logger.error("MISMATCH: %s", line)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
