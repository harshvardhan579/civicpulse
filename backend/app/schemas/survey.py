"""Request and response schemas for Survey Intelligence.

Aggregates are **computed from persisted rows on every read**, never stored as
independent counters. A counter would be one more thing to keep in sync with
the rows it describes, and a human correction changes the effective
distribution without touching any model output — exactly the case a cached
count gets wrong.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.enums import SentimentLabel, SurveyDatasetStatus

DatasetName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=140)]


class SurveyResponseResponse(BaseModel):
    """One response with its model label, any human correction, and the effective label."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    dataset_id: UUID
    source_row: int
    response_text: str
    segment_label: str | None

    model_sentiment: SentimentLabel | None
    model_confidence: float | None
    human_sentiment: SentimentLabel | None
    corrected_at: datetime | None

    effective_sentiment: SentimentLabel | None
    """Derived, never stored: human_sentiment ?? model_sentiment."""

    created_at: datetime
    updated_at: datetime


class SentimentBreakdown(BaseModel):
    """Counts and percentages for the three classes, derived from rows."""

    positive: int = 0
    neutral: int = 0
    negative: int = 0
    unlabelled: int = 0

    positive_pct: float = 0.0
    neutral_pct: float = 0.0
    negative_pct: float = 0.0


class SurveyDatasetSummary(BaseModel):
    """Compact dataset representation for campaign-scoped lists."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    campaign_id: UUID
    name: str
    source_filename: str
    status: SurveyDatasetStatus
    response_count: int
    analyzer_provider: str | None
    analyzer_model: str | None
    analysis_version: str | None
    error_code: str | None
    error_message: str | None
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime
    updated_at: datetime


class SurveyDatasetDetail(SurveyDatasetSummary):
    """Full dataset: aggregate results plus every response record."""

    model_distribution: SentimentBreakdown
    """What the classifier said, ignoring corrections."""

    effective_distribution: SentimentBreakdown
    """What a reader should act on: corrections applied."""

    total_responses: int
    corrected_count: int
    average_model_confidence: float | None
    responses: list[SurveyResponseResponse]


class SurveyDatasetListResponse(BaseModel):
    """Paginated dataset list for one campaign."""

    items: list[SurveyDatasetSummary]
    total: int
    limit: int
    offset: int


class SurveyDatasetImportResult(BaseModel):
    """What an import returns: the pending dataset, not an analysis."""

    dataset: SurveyDatasetSummary
    imported_responses: int


class SentimentCorrectionRequest(BaseModel):
    """Set a human sentiment on one response.

    Clearing a correction is a separate DELETE, not a null here — an explicit
    verb is harder to send by accident than an omitted field.
    """

    model_config = ConfigDict(extra="forbid")

    sentiment: SentimentLabel


class SurveyAnalyzerConfigResponse(BaseModel):
    """What the client needs to render the survey feature, and nothing more."""

    provider: str
    model: str
    configured: bool
    is_deterministic_demo: bool
    """True for the fake analyzer, so a UI can say the labels are a
    deterministic stand-in rather than a real model's output."""

    is_local_model: bool
    """True for huggingface: the model runs on this machine and survey text is
    never sent to a hosted service."""

    analysis_version: str
    max_file_bytes: int
    max_responses: int
    max_response_chars: int
    sentiment_labels: list[SentimentLabel] = Field(default_factory=lambda: list(SentimentLabel))
