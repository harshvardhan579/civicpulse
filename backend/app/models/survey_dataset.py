"""The SurveyDataset domain model — one imported set of synthetic responses.

Import and analysis are deliberately separate. A dataset is persisted
``pending`` with its validated responses before any model runs, so a failed or
misconfigured analysis never costs the upload and can be retried against
exactly the same rows.

The analyzer provider, model, and analysis version are **snapshotted onto the
dataset** when analysis succeeds, for the same reason Phase 2 snapshots a run's
inputs: swapping the configured analyzer later must not silently rewrite what
an existing result claims to have been produced by.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, uuid_pk
from app.models.enums import SurveyDatasetStatus

# Only the two terminal-ish error states may carry an error, and they must
# carry both halves of it; a succeeded dataset carries neither.
_STATE_CONSISTENCY = """
(status IN ('pending', 'running') AND error_code IS NULL AND error_message IS NULL)
OR (status = 'succeeded'
    AND error_code IS NULL AND error_message IS NULL
    AND analyzer_provider IS NOT NULL AND analyzer_model IS NOT NULL
    AND analysis_version IS NOT NULL AND finished_at IS NOT NULL)
OR (status = 'failed' AND error_code IS NOT NULL AND error_message IS NOT NULL)
"""


class SurveyDataset(Base, TimestampMixin):
    """One imported CSV of synthetic survey responses and its analysis state."""

    __tablename__ = "survey_datasets"

    id: Mapped[uuid.UUID] = uuid_pk()
    campaign_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("campaigns.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(140), nullable=False)
    # Basename only. The importer strips any directory component, so an upload
    # named "../../etc/passwd" is stored and displayed as "passwd".
    source_filename: Mapped[str] = mapped_column(String(255), nullable=False)

    status: Mapped[SurveyDatasetStatus] = mapped_column(
        SAEnum(
            SurveyDatasetStatus,
            name="survey_dataset_status",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    response_count: Mapped[int] = mapped_column(Integer, nullable=False)

    # Snapshotted at analysis time; NULL until an analysis has succeeded.
    analyzer_provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    analyzer_model: Mapped[str | None] = mapped_column(String(160), nullable=True)
    analysis_version: Mapped[str | None] = mapped_column(String(30), nullable=True)

    # Closed internal vocabulary plus a sentence CivicPulse authored. Upstream
    # model or tokenizer exception text is never stored here.
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    error_message: Mapped[str | None] = mapped_column(String(300), nullable=True)

    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    responses: Mapped[list[SurveyResponse]] = relationship(  # noqa: F821
        back_populates="dataset",
        cascade="all, delete-orphan",
        order_by="SurveyResponse.source_row",
    )

    __table_args__ = (
        CheckConstraint(_STATE_CONSISTENCY, name="ck_survey_datasets_state_consistency"),
        CheckConstraint(
            "response_count BETWEEN 1 AND 200", name="ck_survey_datasets_response_count_range"
        ),
        # Serves "this campaign's datasets, newest first" and any lookup by
        # campaign alone, so no separate campaign_id index is needed.
        Index("ix_survey_datasets_campaign_id_created_at", "campaign_id", text("created_at DESC")),
    )

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return f"SurveyDataset(id={self.id!r}, status={self.status!r}, name={self.name!r})"
