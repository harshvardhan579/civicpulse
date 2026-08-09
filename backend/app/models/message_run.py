"""The MessageRun domain model — one AI Message Studio workflow execution.

A run records what context was sent to a provider, which provider and prompt
version produced the result, and how the workflow ended. Its ``input_snapshot``
is the historical source of truth: campaigns and segments are editable, so a
run that read live rows would silently change its own explanation whenever
someone edited the brief.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, uuid_pk
from app.models.enums import MessageChannel, MessageObjective, MessageRunStatus

# A terminal state must carry a finish time; only the two error states may
# carry an error, and they must carry both halves of it. Expressed as one
# constraint so an impossible combination cannot be written by any code path.
_STATE_CONSISTENCY = """
(status = 'running'
   AND finished_at IS NULL AND error_code IS NULL AND error_message IS NULL)
OR (status = 'succeeded'
   AND finished_at IS NOT NULL AND error_code IS NULL AND error_message IS NULL)
OR (status IN ('partial', 'failed')
   AND finished_at IS NOT NULL AND error_code IS NOT NULL AND error_message IS NOT NULL)
"""


class MessageRun(Base, TimestampMixin):
    """One execution of the generate → critique → bounded-revise workflow."""

    __tablename__ = "message_runs"

    id: Mapped[uuid.UUID] = uuid_pk()
    campaign_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("campaigns.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Retry never mutates its source; it links back to it instead. SET NULL so
    # a cascade that removes the source cannot erase the retry's own history.
    retry_of_run_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("message_runs.id", ondelete="SET NULL"),
        nullable=True,
    )

    status: Mapped[MessageRunStatus] = mapped_column(
        SAEnum(
            MessageRunStatus,
            name="message_run_status",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    channel: Mapped[MessageChannel] = mapped_column(
        SAEnum(
            MessageChannel,
            name="message_channel",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    objective: Mapped[MessageObjective] = mapped_column(
        SAEnum(
            MessageObjective,
            name="message_objective",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )

    guidance: Mapped[str | None] = mapped_column(String(500), nullable=True)
    variants_per_segment: Mapped[int] = mapped_column(Integer, nullable=False)

    # The provenance envelope: model-visible values plus internal campaign and
    # segment UUIDs, validated by InputSnapshotV1 on write. The model-visible
    # *projection* is build_context_block(), which excludes every UUID.
    input_snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False)
    # Normalised per-stage and aggregate usage, validated by ProviderMetadataV1.
    # Absent token counts stay absent — a zero would read as a measurement.
    #
    # No default and no server_default, deliberately (revision 0005 drops the
    # old `'{}'::jsonb`): a bare {} carries no schema_version, and every read
    # dispatches on that version. An unversioned default would make a run
    # unreadable the moment it was created. Callers must write a valid
    # ProviderMetadataV1 — including for a run that has not called anything yet.
    provider_metadata: Mapped[dict] = mapped_column(JSONB, nullable=False)

    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(30), nullable=False)
    schema_version: Mapped[str] = mapped_column(String(30), nullable=False)

    # A closed internal vocabulary and a sentence CivicPulse authored. Provider
    # exception text is never stored here.
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    error_message: Mapped[str | None] = mapped_column(String(300), nullable=True)

    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    is_synthetic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    variants: Mapped[list[MessageVariant]] = relationship(  # noqa: F821
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="(MessageVariant.segment_name_snapshot, MessageVariant.variant_index)",
    )

    __table_args__ = (
        CheckConstraint(_STATE_CONSISTENCY, name="ck_message_runs_state_consistency"),
        CheckConstraint(
            "variants_per_segment BETWEEN 1 AND 2",
            name="ck_message_runs_variants_per_segment_range",
        ),
        CheckConstraint(
            "jsonb_typeof(input_snapshot -> 'segments') = 'array' "
            "AND jsonb_array_length(input_snapshot -> 'segments') BETWEEN 1 AND 3",
            name="ck_message_runs_segment_count_range",
        ),
        # Serves both "list this campaign's runs, newest first" and any lookup
        # by campaign alone, so no separate campaign_id index is needed.
        Index("ix_message_runs_campaign_id_created_at", "campaign_id", text("created_at DESC")),
        # Unique, not merely indexed (revision 0005): a run may have **at most
        # one direct retry child**. Retrying a failed retry therefore extends a
        # chain rather than creating sibling attempts nobody can order. NULL is
        # not distinct-checked by PostgreSQL, so any number of non-retry runs
        # coexist. Also serves the SET NULL referencing scan.
        Index("uq_message_runs_retry_of_run_id", "retry_of_run_id", unique=True),
    )

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return (
            f"MessageRun(id={self.id!r}, status={self.status!r}, campaign_id={self.campaign_id!r})"
        )
