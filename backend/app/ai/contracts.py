"""Frozen V1 contracts for AI structured output and persisted JSON.

Two responsibilities meet here on purpose:

* the models the provider must fill in (``GenerationBatchV1`` and friends), and
* the models that validate what gets written to JSONB columns.

Defining them once means the shape that the provider is asked for is the exact
shape that reaches the database — there is no second, drifting definition.

Every model sets ``extra="forbid"``. A provider that invents a field fails
validation instead of having it silently dropped, which is the difference
between a controlled ``invalid_output`` failure and a half-understood record.

**These models are frozen.** When a shape needs to change, add a ``*V2``
alongside and register it; do not edit a ``*V1`` that historical rows were
written with.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models.enums import MessageChannel, MessageObjective

# --- Shared field types ------------------------------------------------------

SegmentRef = Annotated[str, StringConstraints(pattern=r"^segment_[1-3]$")]
"""Temporary reference the model sees instead of a segment UUID."""

VariantRef = Annotated[str, StringConstraints(pattern=r"^variant_[1-3]_[1-2]$")]
"""Temporary reference of the form ``variant_<segment>_<index>``."""

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
MessageText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=40, max_length=1200)
]
Rationale = Annotated[str, StringConstraints(strip_whitespace=True, min_length=20, max_length=600)]

Rating = Literal["strong", "adequate", "weak"]
"""Ordinal, not numeric. See docs/AI_WORKFLOW.md for the rubric."""


class _Frozen(BaseModel):
    """Base for every versioned contract: strict, and rejects unknown fields."""

    model_config = ConfigDict(extra="forbid")


# --- Input snapshot ----------------------------------------------------------


class SnapshotSegmentV1(_Frozen):
    """One synthetic audience segment exactly as the model will see it."""

    ref: SegmentRef
    segment_id: UUID
    name: str
    perspective: str
    priorities: list[str] = Field(default_factory=list)
    concerns: list[str] = Field(default_factory=list)
    information_needs: list[str] = Field(default_factory=list)


class InputSnapshotV1(_Frozen):
    """Persisted **provenance envelope** for one run, frozen at creation time.

    This is not itself the prompt. It holds the model-visible values *plus*
    internal campaign and segment UUIDs, which exist so a stored run can be
    mapped back to real rows. :func:`app.ai.prompts.build_context_block` is the
    model-visible *projection* of this envelope, and it excludes every UUID.

    Campaigns and segments are editable. Reading live rows later would let an
    edit silently rewrite the explanation of a run that already happened — and
    would make a "retry" run something other than what it claims to retry — so
    every later view, including the claim scan and retry, reads this instead.
    """

    schema_version: Literal["v1"] = "v1"

    campaign_id: UUID
    campaign_title: str
    issue_area: str
    jurisdiction: str
    objective: str
    background: str
    proposed_action: str
    key_facts: list[str] = Field(default_factory=list)
    guardrails: list[str] = Field(default_factory=list)

    segments: list[SnapshotSegmentV1] = Field(min_length=1, max_length=3)

    channel: MessageChannel
    message_objective: MessageObjective
    guidance: str | None = None

    synthetic_declaration: str
    """Plain-text statement that every input and output is fictional."""

    @model_validator(mode="after")
    def _segments_are_positionally_consistent(self) -> InputSnapshotV1:
        """Refs must be ``segment_1..segment_N`` in order, and ids unique.

        The workflow derives a segment's *position* from a variant reference
        and then trusts ``segments[position - 1]`` for the real identity. That
        is only sound if position and ref agree, so the invariant is enforced
        here rather than assumed at the point of use — including when an old
        row is re-read from the database.
        """
        expected = [f"segment_{position}" for position in range(1, len(self.segments) + 1)]
        actual = [segment.ref for segment in self.segments]
        if actual != expected:
            raise ValueError(f"segment refs must be {expected} in order; got {actual}.")

        segment_ids = [segment.segment_id for segment in self.segments]
        if len(set(segment_ids)) != len(segment_ids):
            raise ValueError("segment ids must be unique within a snapshot.")
        return self

    def campaign_fact_text(self) -> str:
        """The stored-fact region only — the sole basis the claim scan compares against.

        Deliberately excludes ``guidance`` (user creative direction, not a
        source of facts) and the segment block (synthetic perspectives, not
        campaign facts), so a number a user typed into guidance cannot launder
        itself into "supported".
        """
        parts = [
            self.campaign_title,
            self.issue_area,
            self.jurisdiction,
            self.objective,
            self.background,
            self.proposed_action,
            *self.key_facts,
            *self.guardrails,
        ]
        return "\n".join(parts)


# --- Generation --------------------------------------------------------------


class GeneratedVariantV1(_Frozen):
    """One generated message, keyed by temporary references only."""

    segment_ref: SegmentRef
    variant_ref: VariantRef
    message_text: MessageText
    rationale: Rationale
    grounded_facts_used: list[ShortText] = Field(default_factory=list, max_length=6)
    """Which stored facts the model says it used. Evidence for a reviewer —
    not enforcement; enforcement is the deterministic claim scan."""


class GenerationBatchV1(_Frozen):
    """Every variant for every segment, produced by one provider call."""

    schema_version: Literal["v1"] = "v1"
    variants: list[GeneratedVariantV1] = Field(min_length=1, max_length=6)


# --- Critique ----------------------------------------------------------------


class DimensionJudgmentV1(_Frozen):
    """A model judgment on one dimension. Ordinal rating plus its reasoning."""

    rating: Rating
    reasoning: ShortText


class CritiqueResultV1(_Frozen):
    """Structured critique of one variant. Stored on the variant as JSONB."""

    schema_version: Literal["v1"] = "v1"

    grounding: DimensionJudgmentV1
    clarity: DimensionJudgmentV1
    specificity: DimensionJudgmentV1
    segment_relevance: DimensionJudgmentV1
    tone_channel_fit: DimensionJudgmentV1
    unsupported_claim_risk: DimensionJudgmentV1
    safety_manipulation_risk: DimensionJudgmentV1

    requires_revision: bool
    revision_instructions: list[ShortText] = Field(default_factory=list, max_length=5)
    summary: ShortText

    @model_validator(mode="after")
    def _instructions_match_decision(self) -> CritiqueResultV1:
        """A revision request without instructions is not actionable, and
        instructions without a request are ambiguous. Reject both."""
        if self.requires_revision and not self.revision_instructions:
            raise ValueError("requires_revision is true but no revision_instructions were given.")
        if not self.requires_revision and self.revision_instructions:
            raise ValueError("revision_instructions were given but requires_revision is false.")
        return self


class VariantCritiqueV1(_Frozen):
    """One variant's critique, tagged with the reference it belongs to."""

    variant_ref: VariantRef
    critique: CritiqueResultV1


class CritiqueBatchV1(_Frozen):
    """Critiques for every generated variant, produced by one provider call."""

    schema_version: Literal["v1"] = "v1"
    critiques: list[VariantCritiqueV1] = Field(min_length=1, max_length=6)


# --- Revision ----------------------------------------------------------------


class RevisedVariantV1(_Frozen):
    """One revised message."""

    variant_ref: VariantRef
    revised_text: MessageText
    changes_made: list[ShortText] = Field(default_factory=list, max_length=5)


class RevisionBatchV1(_Frozen):
    """Revisions for the flagged variants, produced by one provider call."""

    schema_version: Literal["v1"] = "v1"
    revisions: list[RevisedVariantV1] = Field(min_length=1, max_length=6)


# --- Claim scan --------------------------------------------------------------


class ClaimFindingV1(_Frozen):
    """One numeric or date-like token found in generated text but not in the brief."""

    raw: str
    normalized: str
    kind: Literal["number", "percentage", "currency", "year"]


class ClaimScanResultV1(_Frozen):
    """Result of the deterministic unsupported numeric/date claim scan.

    ``flagged`` means "this text contains a number or date the stored brief does
    not". It does **not** mean the text is otherwise accurate: the scan cannot
    see unsupported qualitative claims, invented names, or any hallucination
    without a numeral. See docs/AI_WORKFLOW.md.
    """

    schema_version: Literal["v1"] = "v1"
    flagged: bool
    findings: list[ClaimFindingV1] = Field(default_factory=list)
    scanned_token_count: int = 0


# --- Provider metadata -------------------------------------------------------


class StageUsageV1(_Frozen):
    """Usage for one provider call. Every field optional — absence is not zero.

    A stage that failed reports nothing rather than zeros: a fabricated 0 would
    be indistinguishable from a measured 0 and would quietly corrupt any later
    cost accounting.
    """

    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)
    latency_ms: int | None = Field(default=None, ge=0)


class ProviderMetadataV1(_Frozen):
    """Per-stage and aggregate usage for one run.

    Stages that did not run are absent rather than zeroed, so "the revision
    stage was skipped" and "the revision stage used no tokens" stay
    distinguishable.
    """

    schema_version: Literal["v1"] = "v1"
    provider: str
    model: str
    generation: StageUsageV1 | None = None
    critique: StageUsageV1 | None = None
    revision: StageUsageV1 | None = None
    total: StageUsageV1 | None = None
    provider_call_count: int = Field(
        default=0,
        ge=0,
        le=3,
        description="At most three: one generation, one critique, at most one revision.",
    )
