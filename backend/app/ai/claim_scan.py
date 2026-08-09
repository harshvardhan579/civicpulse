"""Deterministic unsupported numeric/date claim scan.

**Scope, stated up front so it is not overclaimed.** This finds **digit-based**
numbers, percentages, currency amounts, and year-like values that appear in
generated text but not in the stored campaign facts. It is *not* a general
hallucination detector. It cannot see:

* unsupported qualitative claims ("widely supported", "the fastest option"),
* invented names, organisations, places, or endorsements,
* causal or predictive claims,
* any fabrication that contains no numeral,
* **spelled-out word numbers in generated output** — see below.

**Asymmetric word-number handling, deliberately.** Word numbers ("three") are
read from the stored *facts*, so a fact saying "three crossings" supports
generated "3 crossings". They are **not** read from generated *output*, because
ordinary prose is full of them — "one community", "one clear goal", "one
proposal" — and treating each as a factual claim made the detector force
revisions of entirely harmless sentences.

That is a documented false negative: generated text asserting "seven
neighbourhoods" in words will not be flagged, while "7 neighbourhoods" will.
For this bounded MVP a quiet miss is preferable to automatically rewriting
correct prose, and the limitation is pinned by a test so it cannot be
forgotten or silently overclaimed in the UI.

Nothing in the API, the UI, or the documentation may describe it as more than
it is. What it does do, it does deterministically: the same text and the same
brief always produce the same result, with no model involved.

Comparison is against the *stored campaign-fact region* of ``InputSnapshotV1``
only — never the live campaign row (which may have been edited since), never
the segment block (synthetic perspectives are not campaign facts), and never
the user's creative guidance (so a number typed into guidance cannot launder
itself into "supported").

Matching is on **numeric value alone**, ignoring the kind. "three crossings" in
the brief therefore supports "3 crossings" in the output, and ``1,200``
supports ``1200``. Being permissive here is deliberate: the scan exists to
catch numbers invented from nothing, and a stricter rule would mostly produce
false positives on legitimate rephrasing.
"""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation

from app.ai.contracts import ClaimFindingV1, ClaimScanResultV1

_WORD_NUMBERS: dict[str, int] = {
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
}

_MULTIPLIERS: dict[str, int] = {"k": 1_000, "m": 1_000_000, "b": 1_000_000_000}

# Alternation ordered most-specific first, so "$1.5M" is read as one currency
# token rather than as the bare number 1.5 followed by stray text.
#
# The multiplier suffix is closed with `\b`, which is what stops "$5 more"
# from being read as five million: `m` followed by `o` is not a word boundary,
# so the optional group backtracks to empty instead of swallowing the word.
_MULTIPLIER_GROUP = r"(?:\s*[KkMmBb](?:n|illion)?\b)?"

_TOKEN_PATTERN = re.compile(
    r"""
    (?P<currency>[$€£]\s?\d[\d,]*(?:\.\d+)?"""
    + _MULTIPLIER_GROUP
    + r""")
  | (?P<percentage>\d[\d,]*(?:\.\d+)?\s*(?:%|\bpercent\b|\bpercentage\ points?\b))
  | (?P<number>\b\d[\d,]*(?:\.\d+)?"""
    + _MULTIPLIER_GROUP
    + r""")
  | (?P<word>\b(?:"""
    + "|".join(_WORD_NUMBERS)
    + r""")\b)
    """,
    re.VERBOSE | re.IGNORECASE,
)

_MULTIPLIER_SUFFIX = re.compile(r"([KkMmBb])(?:n|illion)?\s*$")


def _canonical(value: Decimal) -> str:
    """Render a Decimal so equal values share one string.

    ``normalize()`` alone turns 1200 into ``1.2E+3``; the quantize-to-integer
    branch keeps whole numbers readable and, more importantly, keeps ``1200``
    and ``1200.0`` comparing equal.
    """
    normalized = value.normalize()
    if normalized == normalized.to_integral_value():
        # int() rather than to_integral_value(): the latter keeps the exponent,
        # rendering 1200 as "1.2E+3" — equal for comparison, but unreadable in
        # a stored finding a human is meant to check.
        return str(int(normalized))
    return format(normalized, "f")


def _parse_numeric(raw: str) -> Decimal | None:
    """Turn one matched token into a comparable Decimal, or None if unusable."""
    cleaned = raw.strip()
    multiplier = 1
    suffix_match = _MULTIPLIER_SUFFIX.search(cleaned)
    if suffix_match:
        multiplier = _MULTIPLIERS[suffix_match.group(1).lower()]
        cleaned = cleaned[: suffix_match.start()]

    cleaned = re.sub(r"[$€£,%\s]", "", cleaned)
    cleaned = re.sub(r"(?i)(percentage\ points?|percent)$", "", cleaned)
    if not cleaned:
        return None
    try:
        return Decimal(cleaned) * multiplier
    except (InvalidOperation, ValueError):
        return None


def _classify(kind_group: str, value: Decimal) -> str:
    """Label a token for display. Matching never depends on this."""
    if kind_group == "currency":
        return "currency"
    if kind_group == "percentage":
        return "percentage"
    if value == value.to_integral_value() and 1900 <= int(value) <= 2099:
        return "year"
    return "number"


def extract_values(text: str, *, include_word_numbers: bool = False) -> list[tuple[str, str, str]]:
    """Return ``(raw, normalized, kind)`` for numeric/date tokens in ``text``.

    ``include_word_numbers`` is enabled only when reading the stored facts, so
    a fact written as "three crossings" can support generated "3 crossings"
    without every "one" in generated prose becoming a claim to verify.
    """
    found: list[tuple[str, str, str]] = []
    for match in _TOKEN_PATTERN.finditer(text or ""):
        group_name = match.lastgroup or "number"
        raw = match.group(group_name)

        if group_name == "word":
            if not include_word_numbers:
                continue
            value = Decimal(_WORD_NUMBERS[raw.lower()])
        else:
            parsed = _parse_numeric(raw)
            if parsed is None:
                continue
            value = parsed

        found.append((raw.strip(), _canonical(value), _classify(group_name, value)))
    return found


def supported_values(fact_text: str) -> set[str]:
    """Normalized numeric values the stored campaign facts contain.

    Word numbers count here — this is the side of the comparison where they
    establish support.
    """
    return {normalized for _, normalized, _ in extract_values(fact_text, include_word_numbers=True)}


def scan_text(text: str, fact_text: str) -> ClaimScanResultV1:
    """Scan generated ``text`` against the stored campaign-fact region.

    Returns a ``ClaimScanResultV1`` whose ``flagged`` is true when the text
    contains at least one **digit-based** numeric or date-like value the facts
    do not support. Duplicate findings collapse to the first occurrence, so a
    number repeated three times is reported once.
    """
    supported = supported_values(fact_text)
    findings: list[ClaimFindingV1] = []
    seen: set[str] = set()
    # Generated output: digits only. See the module docstring for why word
    # numbers are read from the facts but not from the output.
    tokens = extract_values(text, include_word_numbers=False)

    for raw, normalized, kind in tokens:
        if normalized in supported or normalized in seen:
            continue
        seen.add(normalized)
        findings.append(ClaimFindingV1(raw=raw, normalized=normalized, kind=kind))

    return ClaimScanResultV1(
        flagged=bool(findings),
        findings=findings,
        scanned_token_count=len(tokens),
    )
