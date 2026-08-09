"""Tests for the deterministic unsupported numeric/date claim scan.

These need no provider and no database: the scan is pure, and its whole value
is that the same text and brief always produce the same verdict.
"""

from __future__ import annotations

import pytest

from app.ai.claim_scan import extract_values, scan_text

FACTS = (
    "Three school-adjacent crossings identified in this fictional scenario. "
    "The upgrade is planned for 2026 across 1,200 households, with 45% support "
    "and a $50,000 invented budget line."
)


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        ("We identified 3 crossings.", "digit form of a word number in the brief"),
        ("About 1200 households are covered.", "comma-stripped equivalent"),
        ("Support sits at 45 percent.", "percent spelled out"),
        ("Work begins in 2026.", "year present in the brief"),
        ("The budget line is $50,000.", "currency present in the brief"),
        ("This proposal helps residents walk to school safely.", "no numerals at all"),
    ],
)
def test_supported_values_are_not_flagged(text: str, reason: str) -> None:
    assert scan_text(text, FACTS).flagged is False, reason


@pytest.mark.parametrize(
    ("text", "expected_raw"),
    [
        ("We expect 8,400 residents to benefit.", "8,400"),
        ("Completion is due in 2031.", "2031"),
        ("The cost is $2.5M overall.", "$2.5M"),
        ("Support has reached 91%.", "91%"),
        ("It affects 7 neighbourhoods.", "7"),
    ],
)
def test_unsupported_values_are_flagged(text: str, expected_raw: str) -> None:
    result = scan_text(text, FACTS)
    assert result.flagged is True
    assert expected_raw in {finding.raw for finding in result.findings}


@pytest.mark.parametrize(
    "text",
    [
        "one community with one clear goal",
        "This is one proposal for one neighbourhood.",
        "It affects seven neighbourhoods.",
    ],
)
def test_word_numbers_in_generated_output_are_out_of_scope(text: str) -> None:
    """A deliberate, documented false negative.

    Word numbers are read from the *facts* (so "three crossings" supports "3
    crossings") but not from generated *output*. Treating every "one" in
    ordinary prose as a factual claim made the detector force revisions of
    entirely harmless sentences — "one community", "one clear goal". The cost
    is that "seven neighbourhoods" in words is missed, which is stated in the
    module docstring and must not be overclaimed in the UI.
    """
    assert scan_text(text, FACTS).flagged is False


def test_multiplier_suffix_does_not_swallow_an_ordinary_word() -> None:
    """ "5 more" must read as 5, not as five million.

    The multiplier group is closed with a word boundary precisely to stop this;
    without it the scan would invent a wildly wrong normalised value and report
    a finding no reviewer could make sense of.
    """
    values = {raw: normalized for raw, normalized, _ in extract_values("We need 5 more.")}
    assert values == {"5": "5"}


def test_large_numbers_normalise_readably() -> None:
    """1,200 must normalise to "1200", not to Decimal's "1.2E+3".

    Both compare equal, but a finding is meant to be read by a human deciding
    whether the number is real.
    """
    normalized = {normalized for _, normalized, _ in extract_values("1,200 households")}
    assert normalized == {"1200"}


def test_repeated_unsupported_value_is_reported_once() -> None:
    result = scan_text("8,400 residents, and again 8400 residents.", FACTS)
    assert result.flagged is True
    assert len(result.findings) == 1


def test_scan_is_deterministic() -> None:
    text = "We expect 8,400 residents by 2031 at a cost of $2.5M."
    first = scan_text(text, FACTS)
    second = scan_text(text, FACTS)
    assert first.model_dump() == second.model_dump()


def test_guidance_numbers_are_not_a_source_of_support() -> None:
    """A number appearing only in user guidance must not make output supported.

    ``campaign_fact_text()`` excludes guidance for exactly this reason; passing
    only the fact region here is what the workflow does.
    """
    assert scan_text("We expect 8,400 residents.", FACTS).flagged is True


def test_empty_text_is_not_flagged() -> None:
    result = scan_text("", FACTS)
    assert result.flagged is False
    assert result.scanned_token_count == 0


def test_a_word_number_in_the_facts_still_supports_a_digit_in_output() -> None:
    """The asymmetry that makes the narrowed scope safe.

    "Three school-adjacent crossings" in the brief must keep supporting "3
    crossings" in generated output, or narrowing the output side would have
    created a false *positive* instead.
    """
    assert scan_text("We identified 3 crossings this cycle.", FACTS).flagged is False


def test_scan_does_not_claim_to_detect_qualitative_claims() -> None:
    """A documented limitation, pinned so it cannot be quietly overclaimed.

    "widely supported" is an unsupported qualitative claim. The scan cannot see
    it, and this test exists so nobody later describes the scan as a general
    hallucination detector without a failing test to argue with.
    """
    assert scan_text("This is widely supported by everyone.", FACTS).flagged is False
