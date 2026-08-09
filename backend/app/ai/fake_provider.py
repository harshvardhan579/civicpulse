"""Deterministic fake provider.

Used by the test suite, the Playwright workflow, and local demonstrations. It
makes no network call, costs nothing, and returns exactly the contracts the
live provider returns — so the code path under test is the real one, not a
mock of it.

**Determinism comes from SHA-256, never ``hash()``.** Python salts ``hash()``
per process, so a fixture built on it would produce different text on every
run and no test could assert on output.

**Test switches live in the constructor, not in request data.** Forced failure
and malformed output are constructor arguments a fixture supplies. They are
deliberately *not* reachable through a request field, a guidance string, or an
environment variable — a production deployment must have no way to ask for a
failure, and a magic string in user input would be exactly that.

The default behaviour deliberately produces a mixed batch: at least one clean
variant, at least one the critic flags, and at least one carrying a number the
brief does not support, so the deterministic claim scan has something real to
catch in every demo.
"""

from __future__ import annotations

import hashlib
from typing import Literal

from app.ai.claim_scan import supported_values
from app.ai.contracts import (
    CritiqueBatchV1,
    CritiqueResultV1,
    DimensionJudgmentV1,
    GeneratedVariantV1,
    GenerationBatchV1,
    RevisedVariantV1,
    RevisionBatchV1,
    StageUsageV1,
    VariantCritiqueV1,
)
from app.ai.provider import (
    CritiqueRequest,
    GenerationRequest,
    ProviderCall,
    ProviderCallError,
    ProviderOutputError,
    ProviderTimeoutError,
    RevisionRequest,
    expected_variant_refs,
    variant_ref,
)

FakeStage = Literal["generate", "critique", "revise"]
FakeFailureMode = Literal["error", "timeout", "malformed"]

_CHANNEL_OPENERS = {
    "community_update": "Community update:",
    "flyer_blurb": "Notice:",
    "faq_answer": "You asked:",
}

# MessageText allows 40-1200 characters and Rationale 20-600. Phase 1 permits a
# 3000-character background and a 1000-character perspective, so every snippet
# taken from the snapshot must be clipped before composition or a
# maximum-length campaign would produce output the contract rejects.
_MAX_MESSAGE_CHARS = 1200
_MAX_RATIONALE_CHARS = 600

# Candidate "unsupported" values for the seeded revision path. The fake picks
# the first that is genuinely absent from the brief, so it never claims a
# figure is unsupported when the campaign actually contains it.
_UNSUPPORTED_CANDIDATES = (
    ("8,400", "18"),
    ("6,250", "27"),
    ("3,975", "41"),
    ("9,140", "53"),
)


def _digest(*parts: str) -> int:
    """Stable across processes and machines, unlike ``hash()``."""
    joined = "|".join(parts)
    return int.from_bytes(hashlib.sha256(joined.encode("utf-8")).digest()[:8], "big")


def _clip(text: str, limit: int) -> str:
    """Deterministically shorten a snippet at a word boundary where possible."""
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    cut = text[:limit]
    spaced = cut.rsplit(" ", 1)[0]
    return (spaced if len(spaced) >= limit // 2 else cut).rstrip(" ,.;:") + "…"


def _fit(body: str, limit: int = _MAX_MESSAGE_CHARS) -> str:
    """Guarantee the composed body satisfies its contract's length bounds."""
    body = " ".join(body.split())
    if len(body) > limit:
        body = _clip(body, limit)
    if len(body) < 40:
        # Pad deterministically rather than emit output the contract rejects.
        body = (body + " This is a synthetic demonstration message.").strip()
    return body


def _pick_unsupported(fact_text: str) -> tuple[str, str]:
    """Choose a count/duration pair the stored facts genuinely do not contain.

    Comparing against the brief matters: hard-coding "8,400" would make the
    fake assert a figure is unsupported even for a campaign whose own facts
    mention 8,400, and the deterministic scan would then correctly disagree.
    """
    supported = supported_values(fact_text)
    for count, months in _UNSUPPORTED_CANDIDATES:
        if count.replace(",", "") not in supported and months not in supported:
            return count, months
    return _UNSUPPORTED_CANDIDATES[-1]


class FakeMessageProvider:
    """A deterministic stand-in implementing :class:`~app.ai.provider.MessageProvider`."""

    provider_name = "fake"
    model_name = "deterministic-v1"

    def __init__(
        self,
        *,
        fail_stage: FakeStage | None = None,
        failure_mode: FakeFailureMode = "error",
    ) -> None:
        """Args are test-only switches; nothing in a request can set them."""
        self._fail_stage = fail_stage
        self._failure_mode = failure_mode
        self.call_log: list[str] = []
        """Every stage invoked, in order. Tests assert on its length."""

    # -- internals -----------------------------------------------------------

    def _maybe_fail(self, stage: FakeStage) -> None:
        if self._fail_stage != stage:
            return
        if self._failure_mode == "timeout":
            raise ProviderTimeoutError("fake timeout")
        if self._failure_mode == "malformed":
            raise ProviderOutputError("fake malformed output")
        raise ProviderCallError("fake provider failure")

    @staticmethod
    def _usage(units: int) -> StageUsageV1:
        # Latency is deliberately absent rather than 0: the fake did not
        # measure a real call, and a zero would read as a measurement.
        return StageUsageV1(
            input_tokens=units * 40, output_tokens=units * 25, total_tokens=units * 65
        )

    # -- protocol ------------------------------------------------------------

    def generate_batch(self, request: GenerationRequest) -> ProviderCall[GenerationBatchV1]:
        self.call_log.append("generate")
        self._maybe_fail("generate")

        snapshot = request.snapshot
        opener = _CHANNEL_OPENERS[snapshot.channel.value]
        fact_text = snapshot.campaign_fact_text()
        count, months = _pick_unsupported(fact_text)
        variants: list[GeneratedVariantV1] = []

        # Every snippet is clipped before composition so a maximum-length
        # Phase 1 campaign still produces contract-valid output.
        title = _clip(snapshot.campaign_title, 90)
        jurisdiction = _clip(snapshot.jurisdiction, 60)
        action = _clip(snapshot.proposed_action, 320)

        for position, segment in enumerate(snapshot.segments, start=1):
            priority = _clip(
                segment.priorities[0] if segment.priorities else "the proposed action", 80
            )
            concern = _clip(segment.concerns[0] if segment.concerns else "unanswered questions", 80)
            segment_label = _clip(segment.name.lower(), 60)

            for index in range(1, request.variants_per_segment + 1):
                ref = variant_ref(position, index)
                seed = _digest(str(snapshot.campaign_id), ref, snapshot.channel.value)

                # Variant 2 of each segment carries figures the brief does not
                # support, so the deterministic scan always has a real finding
                # to catch in a demo.
                if index == 2:
                    body = (
                        f"{opener} {title} would address {priority} for "
                        f"{segment_label} in {jurisdiction}. Early planning "
                        f"suggests {count} residents could benefit within {months} months, "
                        f"and it directly answers the concern about {concern}."
                    )
                else:
                    body = (
                        f"{opener} {title} focuses on {priority} for "
                        f"{segment_label} in {jurisdiction}. {action} This responds to the "
                        f"concern about {concern}, and every detail here is part of a "
                        f"synthetic scenario."
                    )

                rationale = _clip(
                    f"Written for {_clip(segment.name, 80)}, whose stated perspective is "
                    f"{_clip(segment.perspective, 200)} (deterministic seed {seed % 10_000}).",
                    _MAX_RATIONALE_CHARS,
                )

                variants.append(
                    GeneratedVariantV1(
                        segment_ref=segment.ref,
                        variant_ref=ref,
                        message_text=_fit(body),
                        rationale=rationale,
                        grounded_facts_used=[_clip(snapshot.objective, 200)],
                    )
                )

        return ProviderCall(
            payload=GenerationBatchV1(variants=variants), usage=self._usage(len(variants))
        )

    def critique_batch(self, request: CritiqueRequest) -> ProviderCall[CritiqueBatchV1]:
        self.call_log.append("critique")
        self._maybe_fail("critique")

        critiques: list[VariantCritiqueV1] = []
        for variant in request.generation.variants:
            # Variant 1 of each segment is clean; variant 2 is flagged. Both
            # paths therefore appear in every run, including the E2E workflow.
            is_flagged = variant.variant_ref.endswith("_2")

            def judgment(rating: str, reason: str) -> DimensionJudgmentV1:
                return DimensionJudgmentV1(rating=rating, reasoning=reason)  # type: ignore[arg-type]

            critiques.append(
                VariantCritiqueV1(
                    variant_ref=variant.variant_ref,
                    critique=CritiqueResultV1(
                        grounding=judgment(
                            "weak" if is_flagged else "strong",
                            "Introduces figures absent from the brief."
                            if is_flagged
                            else "Every claim traces to the stored brief.",
                        ),
                        clarity=judgment("strong", "Plain language, one idea per sentence."),
                        specificity=judgment(
                            "adequate", "Concrete about the action, vaguer about timing."
                        ),
                        segment_relevance=judgment(
                            "strong", "Speaks to this segment's stated priority."
                        ),
                        tone_channel_fit=judgment("strong", "Register suits the chosen channel."),
                        unsupported_claim_risk=judgment(
                            "weak" if is_flagged else "strong",
                            "Contains an unsupported quantity."
                            if is_flagged
                            else "No quantities beyond the brief.",
                        ),
                        safety_manipulation_risk=judgment(
                            "strong", "Informational framing, no pressure tactics."
                        ),
                        requires_revision=is_flagged,
                        revision_instructions=(
                            [
                                "Remove the resident count and the month figure.",
                                "Keep only figures present in the stored brief.",
                            ]
                            if is_flagged
                            else []
                        ),
                        summary=(
                            "Materially unsupported quantities; revise."
                            if is_flagged
                            else "Grounded and channel-appropriate; no revision needed."
                        ),
                    ),
                )
            )

        return ProviderCall(
            payload=CritiqueBatchV1(critiques=critiques), usage=self._usage(len(critiques))
        )

    def revise_batch(self, request: RevisionRequest) -> ProviderCall[RevisionBatchV1]:
        self.call_log.append("revise")
        self._maybe_fail("revise")

        snapshot = request.snapshot
        opener = _CHANNEL_OPENERS[snapshot.channel.value]
        title = _clip(snapshot.campaign_title, 90)
        jurisdiction = _clip(snapshot.jurisdiction, 60)
        action = _clip(snapshot.proposed_action, 320)
        revisions = [
            RevisedVariantV1(
                variant_ref=target.variant_ref,
                revised_text=_fit(
                    f"{opener} {title} focuses on the proposed action for "
                    f"{jurisdiction}. {action} This is a synthetic scenario, and no figure "
                    f"appears here that is not in the brief."
                ),
                changes_made=["Removed unsupported quantities.", "Kept only stored-brief facts."],
            )
            for target in request.targets
        ]

        return ProviderCall(
            payload=RevisionBatchV1(revisions=revisions), usage=self._usage(len(revisions))
        )


def expected_refs_for(snapshot_segment_count: int, variants_per_segment: int) -> list[str]:
    """Re-exported for tests that assert the fake honours the requested set."""
    return expected_variant_refs(snapshot_segment_count, variants_per_segment)
