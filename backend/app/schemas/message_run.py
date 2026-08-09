"""Request and response schemas for Message Studio runs.

Every write schema forbids extras, so a client sending ``is_synthetic``,
``status``, ``provider``, or an ``id`` gets a ``422`` rather than having it
silently ignored — the same guarantee Phase 1 established for campaigns and
segments.

There is deliberately no create schema for a variant: variants exist only as
workflow output, which is what makes "a client cannot inject message text" true
by construction rather than by validation.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models.enums import (
    MessageChannel,
    MessageObjective,
    MessageRunStatus,
    VariantReviewStatus,
    VariantWorkflowStatus,
)

Guidance = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
EditedText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=40, max_length=4000)
]


class MessageRunCreate(BaseModel):
    """Start one Message Studio run against a campaign's own segments."""

    model_config = ConfigDict(extra="forbid")

    segment_ids: list[UUID] = Field(
        min_length=1,
        max_length=3,
        description="Audience segments belonging to this campaign. 1-3 per run.",
    )
    channel: MessageChannel
    objective: MessageObjective
    variants_per_segment: int = Field(default=2, ge=1, le=2)
    guidance: Guidance | None = Field(
        default=None,
        description="Tone and emphasis only. Never treated as a source of facts.",
    )

    @model_validator(mode="after")
    def _reject_duplicate_segments(self) -> MessageRunCreate:
        """Two copies of one segment would silently halve the requested variety."""
        if len(set(self.segment_ids)) != len(self.segment_ids):
            raise ValueError("segment_ids must not contain duplicates.")
        return self


class VariantApproveRequest(BaseModel):
    """Approve the current candidate."""

    model_config = ConfigDict(extra="forbid")
    action: Literal["approve"]


class VariantRejectRequest(BaseModel):
    """Reject the current candidate."""

    model_config = ConfigDict(extra="forbid")
    action: Literal["reject"]


class VariantEditRequest(BaseModel):
    """Replace the human-facing text, preserving both AI stages underneath."""

    model_config = ConfigDict(extra="forbid")
    action: Literal["edit"]
    human_edited_text: EditedText


VariantReviewRequest = Annotated[
    VariantApproveRequest | VariantRejectRequest | VariantEditRequest,
    Field(discriminator="action"),
]
"""Discriminated on ``action`` so approve, reject, and edit payloads cannot be
ambiguously combined — sending ``human_edited_text`` with ``action="approve"``
is a ``422``, not a silently dropped field."""


class MessageVariantResponse(BaseModel):
    """One variant's full trace, including both claim scans and the review state."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    run_id: UUID
    audience_segment_id: UUID | None
    segment_name_snapshot: str
    variant_index: int
    workflow_status: VariantWorkflowStatus

    original_text: str
    original_rationale: str
    critique: dict[str, Any] | None
    revision_requested: bool | None
    revision_reason: str | None
    revised_text: str | None

    original_claim_scan: dict[str, Any]
    revised_claim_scan: dict[str, Any] | None

    review_status: VariantReviewStatus
    human_edited_text: str | None
    reviewed_at: datetime | None
    edited_at: datetime | None

    final_text: str
    """Derived, never stored: human_edited_text ?? revised_text ?? original_text."""

    created_at: datetime
    updated_at: datetime


class MessageRunSummary(BaseModel):
    """Compact run representation for campaign-scoped lists."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    campaign_id: UUID
    retry_of_run_id: UUID | None
    status: MessageRunStatus
    channel: MessageChannel
    objective: MessageObjective
    variants_per_segment: int
    provider: str
    model: str
    prompt_version: str
    schema_version: str
    error_code: str | None
    error_message: str | None
    started_at: datetime
    finished_at: datetime | None
    is_synthetic: bool
    created_at: datetime
    updated_at: datetime

    variant_count: int
    is_stale: bool
    """Computed on read from LLM_RUN_STALE_MINUTES. Reads never write, so a run
    abandoned by a killed process is reported, not silently mutated."""


class MessageRunDetail(MessageRunSummary):
    """Full run: the frozen input snapshot, provider metadata, and every variant."""

    guidance: str | None
    input_snapshot: dict[str, Any]
    provider_metadata: dict[str, Any]
    variants: list[MessageVariantResponse]


class MessageRunListResponse(BaseModel):
    """Paginated run list for one campaign."""

    items: list[MessageRunSummary]
    total: int
    limit: int
    offset: int


class MessageStudioConfigResponse(BaseModel):
    """What the client needs to render the studio, and nothing more.

    Carries no key, no key prefix, and no key length — only whether the
    configured provider is usable.
    """

    provider: str
    model: str
    configured: bool
    is_deterministic_demo: bool
    """True for the fake provider, so the UI can say the output is a
    deterministic demo rather than a live model."""

    channels: list[MessageChannel]
    objectives: list[MessageObjective]
    max_segments_per_run: int
    max_variants_per_segment: int
    max_provider_calls_per_run: int
    prompt_version: str
    schema_version: str
