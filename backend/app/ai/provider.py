"""Provider boundary for the Message Studio.

One Protocol, three batched operations, two implementations. Batching is the
point: a run makes at most three provider calls no matter how many variants it
produces, because generation, critique, and revision each cover every relevant
variant in a single request.

The error types here are the only ones the workflow and service layers ever
see. Adapters catch whatever their SDK raises and re-raise one of these,
carrying a message CivicPulse authored — upstream exception text never crosses
this boundary, because it can contain a key, a header, or a raw request body.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from app.ai.contracts import (
    CritiqueBatchV1,
    GenerationBatchV1,
    InputSnapshotV1,
    RevisionBatchV1,
    StageUsageV1,
)


class ProviderError(Exception):
    """Base for every provider failure the rest of the application may see.

    ``error_code`` is a closed internal vocabulary; ``safe_message`` is a fixed
    sentence written by CivicPulse. Neither is ever derived from upstream
    exception text.
    """

    error_code = "provider_error"
    safe_message = "The AI provider could not complete this request."


class ProviderNotConfiguredError(ProviderError):
    """The selected provider is missing configuration it requires."""

    error_code = "provider_unconfigured"
    safe_message = "The AI provider is not configured. Set LLM_PROVIDER and its required values."


class ProviderTimeoutError(ProviderError):
    """The provider did not respond within the configured timeout."""

    error_code = "provider_timeout"
    safe_message = "The AI provider did not respond in time."


class ProviderCallError(ProviderError):
    """The provider rejected the request or failed while handling it."""

    error_code = "provider_error"
    safe_message = "The AI provider could not complete this request."


class ProviderOutputError(ProviderError):
    """The provider replied, but its output did not satisfy the contract.

    Raised for malformed structured output *and* for reference-set violations
    (unknown, duplicated, missing, or miscounted variant references). Both mean
    the same thing to a caller: nothing trustworthy came back, and nothing may
    be written.
    """

    error_code = "invalid_output"
    safe_message = "The AI provider returned output that did not match the expected structure."


@dataclass(frozen=True)
class ProviderCall[T]:
    """One provider call's validated payload plus its normalised usage."""

    payload: T
    usage: StageUsageV1


@dataclass(frozen=True)
class GenerationRequest:
    """Everything the generation stage needs. Contains no database session."""

    snapshot: InputSnapshotV1
    variants_per_segment: int


@dataclass(frozen=True)
class CritiqueRequest:
    """The generated batch, to be critiqued in one call."""

    snapshot: InputSnapshotV1
    generation: GenerationBatchV1


@dataclass(frozen=True)
class RevisionTarget:
    """One variant that needs revising, with the reasons it does."""

    variant_ref: str
    current_text: str
    revision_instructions: list[str]
    unsupported_claim_notes: list[str]


@dataclass(frozen=True)
class RevisionRequest:
    """Only the flagged variants, revised in one call."""

    snapshot: InputSnapshotV1
    targets: list[RevisionTarget]


class MessageProvider(Protocol):
    """What both the live and fake providers must implement, identically."""

    provider_name: str
    model_name: str

    def generate_batch(self, request: GenerationRequest) -> ProviderCall[GenerationBatchV1]:
        """Produce every variant for every segment in one call."""
        ...

    def critique_batch(self, request: CritiqueRequest) -> ProviderCall[CritiqueBatchV1]:
        """Critique every generated variant in one call."""
        ...

    def revise_batch(self, request: RevisionRequest) -> ProviderCall[RevisionBatchV1]:
        """Revise every flagged variant in one call. Invoked at most once."""
        ...


def segment_ref(position: int) -> str:
    """Temporary reference for the segment at 1-based ``position``."""
    return f"segment_{position}"


def variant_ref(segment_position: int, variant_index: int) -> str:
    """Temporary reference for one variant of one segment, both 1-based."""
    return f"variant_{segment_position}_{variant_index}"


def expected_variant_refs(segment_count: int, variants_per_segment: int) -> list[str]:
    """The exact reference set a generation call must return — no more, no less."""
    return [
        variant_ref(segment_position, variant_index)
        for segment_position in range(1, segment_count + 1)
        for variant_index in range(1, variants_per_segment + 1)
    ]


def parse_variant_ref(ref: str) -> tuple[int, int]:
    """Split ``variant_<segment>_<index>`` into its two 1-based positions."""
    try:
        _, segment_position, variant_index = ref.split("_")
        return int(segment_position), int(variant_index)
    except (ValueError, TypeError) as exc:
        raise ProviderOutputError(ProviderOutputError.safe_message) from exc


@dataclass(frozen=True)
class ResolvedVariantRef:
    """A model reference mapped onto a trusted snapshot segment."""

    variant_ref: str
    variant_index: int
    segment_id: UUID
    segment_name: str


def resolve_variant_reference(
    snapshot: InputSnapshotV1, variant_reference: str, claimed_segment_ref: str
) -> ResolvedVariantRef:
    """Turn one generated variant's references into a trusted identity.

    This is the **only** path from provider output to a database identity, and
    it never trusts ``claimed_segment_ref`` as an identity. The segment
    position is derived from the *variant* reference; the model's own
    ``segment_ref`` is then required to agree with it, and the resulting
    identity is read from the snapshot rather than from anything the model
    said.

    Without the agreement check, a response pairing ``variant_1_1`` with
    ``segment_2`` would satisfy a set-level reference check while silently
    attaching one segment's message to another segment's id — a mislabelled
    message about the wrong audience, persisted and indistinguishable from a
    correct one.

    Raises:
        ProviderOutputError: on a malformed reference, an out-of-range segment
            position, or a mismatch between the derived and claimed segment.
    """
    segment_position, variant_index = parse_variant_ref(variant_reference)

    if not 1 <= segment_position <= len(snapshot.segments):
        raise ProviderOutputError(ProviderOutputError.safe_message)

    expected_segment_ref = segment_ref(segment_position)
    if claimed_segment_ref != expected_segment_ref:
        raise ProviderOutputError(ProviderOutputError.safe_message)

    # InputSnapshotV1 guarantees segments[i].ref == segment_{i+1}, so position
    # indexing is sound; assert the invariant rather than assume it.
    segment = snapshot.segments[segment_position - 1]
    if segment.ref != expected_segment_ref:  # pragma: no cover - contract invariant
        raise ProviderOutputError(ProviderOutputError.safe_message)

    return ResolvedVariantRef(
        variant_ref=variant_reference,
        variant_index=variant_index,
        segment_id=segment.segment_id,
        segment_name=segment.name,
    )
