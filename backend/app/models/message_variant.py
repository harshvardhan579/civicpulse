"""The MessageVariant domain model — one generated message and its trace.

A variant preserves every stage separately: the original generated text is
never overwritten, a revision is stored alongside it rather than replacing it,
and a human edit is a third field again. That is what makes the trace
inspectable — at no point can a later stage erase what an earlier one produced.

Final text is derived, never stored:
``human_edited_text ?? revised_text ?? original_text``. A stored copy would be
a fourth representation free to drift from the three real ones.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, uuid_pk
from app.models.enums import VariantReviewStatus, VariantWorkflowStatus

# Each workflow state pins exactly which trace columns must and must not be
# populated, so a half-written variant cannot reach the table. Strengthened in
# revision 0005 to cover revision_reason and revised_claim_scan as well: the
# original constraint left both unconstrained, so a `generated` row could carry
# a revision reason it never had, and a `revised` row could omit the scan of
# the very text it produced.
_WORKFLOW_CONSISTENCY = """
(workflow_status = 'generated'
   AND critique IS NULL AND revision_requested IS NULL AND revision_reason IS NULL
   AND revised_text IS NULL AND revised_claim_scan IS NULL)
OR (workflow_status = 'critiqued'
   AND critique IS NOT NULL AND revision_requested IS NOT NULL
   AND revision_reason IS NOT NULL AND revised_text IS NULL
   AND revised_claim_scan IS NULL)
OR (workflow_status = 'revised'
   AND critique IS NOT NULL AND revision_requested IS TRUE
   AND revision_reason IS NOT NULL AND revised_text IS NOT NULL
   AND revised_claim_scan IS NOT NULL)
"""


class MessageVariant(Base, TimestampMixin):
    """One generated message variant with its critique, revision, and review."""

    __tablename__ = "message_variants"

    id: Mapped[uuid.UUID] = uuid_pk()
    run_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("message_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    # SET NULL, not CASCADE: deleting a synthetic audience segment must not
    # destroy the record of what was generated for it. The name snapshot below
    # keeps the trace readable afterwards — the same reasoning that keeps
    # ActivityEvent.entity_id a plain UUID rather than a foreign key.
    audience_segment_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("audience_segments.id", ondelete="SET NULL"),
        nullable=True,
    )
    segment_name_snapshot: Mapped[str] = mapped_column(String(120), nullable=False)
    variant_index: Mapped[int] = mapped_column(Integer, nullable=False)

    workflow_status: Mapped[VariantWorkflowStatus] = mapped_column(
        SAEnum(
            VariantWorkflowStatus,
            name="variant_workflow_status",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )

    original_text: Mapped[str] = mapped_column(Text, nullable=False)
    original_rationale: Mapped[str] = mapped_column(Text, nullable=False)

    # CritiqueResultV1. NULL only while workflow_status = 'generated'.
    #
    # none_as_null=True matters: SQLAlchemy's JSON default turns Python None
    # into the JSON scalar `null`, which is NOT SQL NULL. Without it the
    # workflow-consistency CHECK below can never be satisfied for a `generated`
    # row, and `critique IS NULL` would silently be false everywhere.
    critique: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True), nullable=True)
    # Nullable only before critique completes; the CHECK above enforces that.
    revision_requested: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    revision_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    revised_text: Mapped[str | None] = mapped_column(Text, nullable=True)

    # ClaimScanResultV1 for each text the workflow produced. Stored separately
    # so "what did the revision actually fix" is answerable from the row.
    original_claim_scan: Mapped[dict] = mapped_column(JSONB, nullable=False)
    revised_claim_scan: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True), nullable=True)

    review_status: Mapped[VariantReviewStatus] = mapped_column(
        SAEnum(
            VariantReviewStatus,
            name="variant_review_status",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        default=VariantReviewStatus.PENDING,
        server_default=VariantReviewStatus.PENDING.value,
    )
    human_edited_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    run: Mapped[MessageRun] = relationship(back_populates="variants")  # noqa: F821

    __table_args__ = (
        # Standard NULLS DISTINCT, deliberately. The constraint's job is to stop
        # duplicate variants being *written*, and at write time
        # audience_segment_id is always non-null. NULLS NOT DISTINCT was tried
        # and is actively wrong here: once a campaign's segments are deleted,
        # every variant_index=1 row collapses to (run, NULL, 1) and the FK's
        # SET NULL action fails, making segment deletion impossible for any run
        # spanning two or more segments.
        UniqueConstraint(
            "run_id",
            "audience_segment_id",
            "variant_index",
            name="uq_message_variants_run_segment_index",
        ),
        CheckConstraint(
            "variant_index BETWEEN 1 AND 2", name="ck_message_variants_variant_index_range"
        ),
        CheckConstraint(_WORKFLOW_CONSISTENCY, name="ck_message_variants_workflow_consistency"),
        CheckConstraint(
            "(review_status = 'pending' AND reviewed_at IS NULL) "
            "OR (review_status IN ('approved', 'rejected') AND reviewed_at IS NOT NULL)",
            name="ck_message_variants_review_consistency",
        ),
        CheckConstraint(
            "(human_edited_text IS NULL AND edited_at IS NULL) "
            "OR (human_edited_text IS NOT NULL AND edited_at IS NOT NULL)",
            name="ck_message_variants_edit_consistency",
        ),
        # Serves the detail page's "this run's variants" read and any filter by
        # review state, so no separate run_id index is needed.
        Index("ix_message_variants_run_id_review_status", "run_id", "review_status"),
        # Not for querying: PostgreSQL scans referencing rows when a segment is
        # deleted and this column is set to NULL.
        Index("ix_message_variants_audience_segment_id", "audience_segment_id"),
    )

    @property
    def final_text(self) -> str:
        """The text a reviewer would act on, derived from the three stored stages."""
        return self.human_edited_text or self.revised_text or self.original_text

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return (
            f"MessageVariant(id={self.id!r}, run_id={self.run_id!r}, "
            f"workflow_status={self.workflow_status!r})"
        )
