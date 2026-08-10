"""The SurveyResponse domain model — one synthetic response and its sentiment.

The model's label and confidence are **immutable once written**. A human
correction is a separate column, never an overwrite: a reviewer disagreeing
with the classifier is a fact about the review, not evidence the model said
something else. Both are needed to answer "how often was the model corrected",
which is the only honest way to talk about its accuracy here.

Effective sentiment is derived, never stored:
``human_sentiment ?? model_sentiment``.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, uuid_pk
from app.models.enums import SentimentLabel

# One shared type instance for both sentiment columns. Two separately
# constructed SAEnum(name="sentiment_label") objects would each try to emit
# CREATE TYPE, and the second would fail.
_SENTIMENT = SAEnum(
    SentimentLabel,
    name="sentiment_label",
    values_callable=lambda enum_cls: [member.value for member in enum_cls],
)


class SurveyResponse(Base, TimestampMixin):
    """One synthetic survey response, its model label, and any human correction."""

    __tablename__ = "survey_responses"

    id: Mapped[uuid.UUID] = uuid_pk()
    dataset_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("survey_datasets.id", ondelete="CASCADE"),
        nullable=False,
    )

    # 1-based row number from the source CSV, so a reviewer can trace a row back
    # to the file they uploaded. Unique per dataset.
    source_row: Mapped[int] = mapped_column(Integer, nullable=False)
    response_text: Mapped[str] = mapped_column(Text, nullable=False)
    segment_label: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # NULL until the dataset has been analysed; never rewritten afterwards.
    model_sentiment: Mapped[SentimentLabel | None] = mapped_column(_SENTIMENT, nullable=True)
    model_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)

    human_sentiment: Mapped[SentimentLabel | None] = mapped_column(_SENTIMENT, nullable=True)
    corrected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    dataset: Mapped[SurveyDataset] = relationship(back_populates="responses")  # noqa: F821

    __table_args__ = (
        UniqueConstraint("dataset_id", "source_row", name="uq_survey_responses_dataset_row"),
        CheckConstraint("source_row >= 1", name="ck_survey_responses_source_row_positive"),
        CheckConstraint(
            "char_length(response_text) BETWEEN 1 AND 2000",
            name="ck_survey_responses_text_length",
        ),
        # A label and its confidence are written together or not at all — a
        # label without a confidence would be unauditable, and a confidence
        # without a label meaningless.
        CheckConstraint(
            "(model_sentiment IS NULL AND model_confidence IS NULL) "
            "OR (model_sentiment IS NOT NULL AND model_confidence IS NOT NULL)",
            name="ck_survey_responses_model_pair",
        ),
        CheckConstraint(
            "model_confidence IS NULL OR (model_confidence >= 0 AND model_confidence <= 1)",
            name="ck_survey_responses_confidence_range",
        ),
        # A correction only exists alongside its timestamp, and only for a
        # response the model actually labelled.
        CheckConstraint(
            "(human_sentiment IS NULL AND corrected_at IS NULL) "
            "OR (human_sentiment IS NOT NULL AND corrected_at IS NOT NULL "
            "    AND model_sentiment IS NOT NULL)",
            name="ck_survey_responses_correction_pair",
        ),
        Index("ix_survey_responses_dataset_id_model_sentiment", "dataset_id", "model_sentiment"),
    )

    @property
    def effective_sentiment(self) -> SentimentLabel | None:
        """What a reader should act on: the human's call when they made one."""
        return self.human_sentiment or self.model_sentiment

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return (
            f"SurveyResponse(id={self.id!r}, dataset_id={self.dataset_id!r}, "
            f"source_row={self.source_row!r})"
        )
