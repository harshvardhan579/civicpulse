"""Survey Intelligence endpoints.

Import and analysis are separate verbs on purpose: an upload is validated and
persisted before any model runs, so a classifier failure never costs the data
and a dataset can be re-analysed without re-uploading.

There is no endpoint that writes a model label. Labels exist only as analyzer
output; a client can correct one, never author one.
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, File, Form, Path, Query, UploadFile, status

from app.core.config import SurveyAnalyzerProvider, get_settings
from app.db.session import SessionDep
from app.models.enums import SentimentLabel
from app.schemas.common import ErrorResponse
from app.schemas.survey import (
    SentimentCorrectionRequest,
    SurveyAnalyzerConfigResponse,
    SurveyDatasetDetail,
    SurveyDatasetImportResult,
    SurveyDatasetListResponse,
    SurveyDatasetSummary,
    SurveyResponseResponse,
)
from app.services import campaigns as campaign_service
from app.services import survey_datasets, survey_review
from app.survey.analyzer import ANALYSIS_VERSION
from app.survey.csv_import import MAX_FILE_BYTES, MAX_RESPONSE_CHARS, MAX_RESPONSES

survey_router = APIRouter(prefix="/survey", tags=["survey intelligence"])
datasets_router = APIRouter(prefix="/survey-datasets", tags=["survey intelligence"])
campaign_datasets_router = APIRouter(prefix="/campaigns", tags=["survey intelligence"])

CampaignId = Annotated[uuid.UUID, Path(description="Campaign identifier.")]
DatasetId = Annotated[uuid.UUID, Path(description="Survey dataset identifier.")]
ResponseId = Annotated[uuid.UUID, Path(description="Survey response identifier.")]


def _to_detail(dataset) -> SurveyDatasetDetail:
    return SurveyDatasetDetail(
        **SurveyDatasetSummary.model_validate(dataset).model_dump(),
        **survey_datasets.aggregate(dataset),
        responses=[SurveyResponseResponse.model_validate(row) for row in dataset.responses],
    )


@survey_router.get(
    "/config",
    response_model=SurveyAnalyzerConfigResponse,
    summary="Survey analyzer availability and limits",
)
def get_survey_config() -> SurveyAnalyzerConfigResponse:
    """Report whether sentiment analysis is usable, and under what limits.

    Carries no credential of any kind — the analyzer is a local model or a
    deterministic stand-in, and neither has one.
    """
    settings = get_settings()
    provider = settings.survey_analyzer_provider
    return SurveyAnalyzerConfigResponse(
        provider=provider.value,
        model=(
            settings.survey_analyzer_model if provider is SurveyAnalyzerProvider.HUGGINGFACE else ""
        ),
        configured=settings.survey_analyzer_configured,
        is_deterministic_demo=provider is SurveyAnalyzerProvider.FAKE,
        is_local_model=provider is SurveyAnalyzerProvider.HUGGINGFACE,
        analysis_version=ANALYSIS_VERSION,
        max_file_bytes=MAX_FILE_BYTES,
        max_responses=MAX_RESPONSES,
        max_response_chars=MAX_RESPONSE_CHARS,
    )


@campaign_datasets_router.get(
    "/{campaign_id}/survey-datasets",
    response_model=SurveyDatasetListResponse,
    summary="List a campaign's survey datasets",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def list_campaign_datasets(
    campaign_id: CampaignId,
    db: SessionDep,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> SurveyDatasetListResponse:
    campaign_service.get_campaign_or_404(db, campaign_id)
    datasets, total = survey_datasets.list_datasets(db, campaign_id, limit=limit, offset=offset)
    return SurveyDatasetListResponse(
        items=[SurveyDatasetSummary.model_validate(d) for d in datasets],
        total=total,
        limit=limit,
        offset=offset,
    )


@campaign_datasets_router.post(
    "/{campaign_id}/survey-datasets",
    response_model=SurveyDatasetImportResult,
    status_code=status.HTTP_201_CREATED,
    summary="Import a CSV of synthetic survey responses",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "Invalid CSV or limits exceeded."},
    },
)
async def import_survey_dataset(
    campaign_id: CampaignId,
    db: SessionDep,
    name: Annotated[str, Form(min_length=1, max_length=140)],
    file: Annotated[UploadFile, File(description="UTF-8 CSV with a 'response' column.")],
) -> SurveyDatasetImportResult:
    """Validate and persist a dataset as ``pending``. Analysis is a separate call."""
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    # Bounded read: the size limit is enforced again in the parser, but reading
    # an unbounded upload into memory first would defeat the point of a limit.
    raw = await file.read(MAX_FILE_BYTES + 1)
    dataset = survey_datasets.import_dataset(
        db, campaign, name=name, filename=file.filename, raw=raw
    )
    return SurveyDatasetImportResult(
        dataset=SurveyDatasetSummary.model_validate(dataset),
        imported_responses=dataset.response_count,
    )


@datasets_router.get(
    "/{dataset_id}",
    response_model=SurveyDatasetDetail,
    summary="Get a dataset with its aggregate sentiment results",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def get_survey_dataset(dataset_id: DatasetId, db: SessionDep) -> SurveyDatasetDetail:
    """Read-only. Every aggregate is derived from the persisted rows."""
    return _to_detail(survey_datasets.get_dataset_or_404(db, dataset_id))


@datasets_router.delete(
    "/{dataset_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a survey dataset and its imported responses",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
    },
)
def delete_survey_dataset(dataset_id: DatasetId, db: SessionDep) -> None:
    """Permanently remove one dataset, its responses, results, and corrections.

    The campaign and every other dataset it owns are untouched — the cascade
    runs from campaign to dataset, never the reverse. Refused with `409` while
    an analysis is running.
    """
    survey_datasets.delete_dataset(db, dataset_id)


@datasets_router.get(
    "/{dataset_id}/responses",
    response_model=list[SurveyResponseResponse],
    summary="List a dataset's responses, optionally filtered by sentiment",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def list_survey_responses(
    dataset_id: DatasetId,
    db: SessionDep,
    sentiment: Annotated[
        SentimentLabel | None,
        Query(description="Filter by effective sentiment (human correction wins)."),
    ] = None,
) -> list[SurveyResponseResponse]:
    dataset = survey_datasets.get_dataset_or_404(db, dataset_id)
    rows = dataset.responses
    if sentiment is not None:
        rows = [row for row in rows if row.effective_sentiment is sentiment]
    return [SurveyResponseResponse.model_validate(row) for row in rows]


@datasets_router.post(
    "/{dataset_id}/analyze",
    response_model=SurveyDatasetDetail,
    summary="Classify a dataset's responses",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"model": ErrorResponse},
    },
)
def analyze_survey_dataset(dataset_id: DatasetId, db: SessionDep) -> SurveyDatasetDetail:
    """Run the configured analyzer over every response.

    A ``pending`` or ``failed`` dataset may be analysed. A ``running`` or
    already ``succeeded`` one returns ``409`` rather than silently re-running
    and discarding a reviewer's corrections.
    """
    analyzer = survey_datasets.require_configured_analyzer()
    survey_datasets.analyze_dataset(db, dataset_id, analyzer)
    return _to_detail(survey_datasets.get_dataset_or_404(db, dataset_id))


@datasets_router.put(
    "/{dataset_id}/responses/{response_id}/sentiment",
    response_model=SurveyResponseResponse,
    summary="Correct a response's sentiment",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
    },
)
def correct_survey_sentiment(
    dataset_id: DatasetId,
    response_id: ResponseId,
    payload: SentimentCorrectionRequest,
    db: SessionDep,
) -> SurveyResponseResponse:
    """Store a human label beside the model's — never over it."""
    dataset = survey_datasets.get_dataset_or_404(db, dataset_id)
    response = survey_review.get_response_or_404(db, dataset_id, response_id)
    updated = survey_review.set_correction(db, dataset, response, payload.sentiment)
    return SurveyResponseResponse.model_validate(updated)


@datasets_router.delete(
    "/{dataset_id}/responses/{response_id}/sentiment",
    response_model=SurveyResponseResponse,
    summary="Clear a human sentiment correction",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def clear_survey_sentiment(
    dataset_id: DatasetId, response_id: ResponseId, db: SessionDep
) -> SurveyResponseResponse:
    """Revert to the model's label as the effective sentiment."""
    dataset = survey_datasets.get_dataset_or_404(db, dataset_id)
    response = survey_review.get_response_or_404(db, dataset_id, response_id)
    updated = survey_review.clear_correction(db, dataset, response)
    return SurveyResponseResponse.model_validate(updated)
