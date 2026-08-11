"""Human correction of model sentiment.

A correction is stored beside the model's label, never over it. Keeping both is
what makes "the classifier was corrected on 12 of 80 responses" answerable —
and that figure is the only honest thing this project can say about the
model's accuracy on its own data.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import ActivityEventType, EntityType, SentimentLabel
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from app.services.activity import record_event
from app.services.protection import assert_campaign_id_mutable

NOT_ANALYSED_MESSAGE = (
    "This response has not been classified yet, so there is no model label to correct."
)


def _now() -> datetime:
    return datetime.now(UTC)


def get_response_or_404(
    db: Session, dataset_id: uuid.UUID, response_id: uuid.UUID
) -> SurveyResponse:
    """Fetch a response, refusing one scoped to a different dataset.

    404 rather than 403 for a response that exists under another dataset, so
    the API never confirms its existence outside the dataset being addressed —
    the same posture as ``get_segment_or_404``.
    """
    response = db.scalar(
        select(SurveyResponse).where(
            SurveyResponse.id == response_id, SurveyResponse.dataset_id == dataset_id
        )
    )
    if response is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Survey response not found.")
    return response


def _describe(response: SurveyResponse, dataset: SurveyDataset) -> str:
    """Activity text identifying the row without quoting its content."""
    return (
        f"Row {response.source_row} of synthetic survey dataset '{dataset.name}' "
        "had its sentiment corrected by a reviewer."
    )


def set_correction(
    db: Session,
    dataset: SurveyDataset,
    response: SurveyResponse,
    sentiment: SentimentLabel,
) -> SurveyResponse:
    """Record a human sentiment, preserving the model's label and confidence."""
    assert_campaign_id_mutable(db, dataset.campaign_id)
    if response.model_sentiment is None:
        raise HTTPException(status.HTTP_409_CONFLICT, NOT_ANALYSED_MESSAGE)

    if response.human_sentiment is sentiment:
        # No-op: nothing changed, so nothing is written and nothing is logged.
        return response

    response.human_sentiment = sentiment
    response.corrected_at = _now()
    db.flush()

    record_event(
        db,
        campaign_id=dataset.campaign_id,
        event_type=ActivityEventType.SURVEY_RESPONSE_CORRECTED,
        entity_type=EntityType.SURVEY_RESPONSE,
        entity_id=response.id,
        title="Survey sentiment corrected",
        description=_describe(response, dataset),
    )
    db.commit()
    db.refresh(response)
    return response


def clear_correction(
    db: Session, dataset: SurveyDataset, response: SurveyResponse
) -> SurveyResponse:
    """Remove a human correction so the model's label is effective again."""
    assert_campaign_id_mutable(db, dataset.campaign_id)
    if response.human_sentiment is None:
        return response

    response.human_sentiment = None
    response.corrected_at = None
    db.flush()

    record_event(
        db,
        campaign_id=dataset.campaign_id,
        event_type=ActivityEventType.SURVEY_RESPONSE_CORRECTED,
        entity_type=EntityType.SURVEY_RESPONSE,
        entity_id=response.id,
        title="Survey sentiment correction cleared",
        description=(
            f"Row {response.source_row} of synthetic survey dataset '{dataset.name}' "
            "reverted to the model's label."
        ),
    )
    db.commit()
    db.refresh(response)
    return response
