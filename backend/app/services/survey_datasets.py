"""Survey dataset import, analysis, and aggregation.

This module owns every transaction boundary in the feature. The arrangement
mirrors the Message Studio's, for the same reason:

1. a short write transaction imports the dataset as ``pending`` and commits;
2. classification runs with **no transaction open**;
3. a second short write transaction persists every label and the terminal
   state together, or a sanitized failure with nothing partial.

``app.survey`` never receives a session, so step 2 cannot regress into holding
one open across a model call.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.config import Settings, get_settings
from app.models.campaign import Campaign
from app.models.enums import (
    ActivityEventType,
    EntityType,
    SentimentLabel,
    SurveyDatasetStatus,
)
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from app.schemas.survey import SentimentBreakdown
from app.services.activity import record_event
from app.services.protection import assert_campaign_id_mutable, assert_campaign_mutable
from app.survey.analyzer import (
    ANALYSIS_VERSION,
    AnalyzerError,
    AnalyzerInferenceError,
    AnalyzerOutputError,
    SentimentAnalyzer,
    SentimentPrediction,
)
from app.survey.csv_import import CsvImportError, parse_survey_csv, sanitize_filename

logger = logging.getLogger(__name__)

ALREADY_ANALYZED_MESSAGE = (
    "This dataset has already been analysed. Import it again to re-run the classifier."
)
ANALYSIS_IN_PROGRESS_MESSAGE = "This dataset is currently being analysed."
DELETE_WHILE_RUNNING_MESSAGE = (
    "This dataset is being analysed and cannot be deleted until that finishes."
)


def _now() -> datetime:
    return datetime.now(UTC)


# --- import -----------------------------------------------------------------


def import_dataset(
    db: Session, campaign: Campaign, *, name: str, filename: str | None, raw: bytes
) -> SurveyDataset:
    """Validate a CSV and persist it as a ``pending`` dataset, atomically.

    Analysis is deliberately not triggered here: a classifier failure must
    never cost a validated upload, and separating the two means a dataset can
    be re-analysed without re-uploading.
    """
    assert_campaign_mutable(campaign)
    try:
        rows = parse_survey_csv(raw)
    except CsvImportError as exc:
        # The parser's messages describe structure only — never response text —
        # so they are safe to return verbatim.
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None

    dataset = SurveyDataset(
        campaign_id=campaign.id,
        name=name.strip(),
        source_filename=sanitize_filename(filename),
        status=SurveyDatasetStatus.PENDING,
        response_count=len(rows),
    )
    db.add(dataset)
    db.flush()

    for row in rows:
        db.add(
            SurveyResponse(
                dataset_id=dataset.id,
                source_row=row.source_row,
                response_text=row.response_text,
                segment_label=row.segment_label,
            )
        )
    db.flush()

    record_event(
        db,
        campaign_id=campaign.id,
        event_type=ActivityEventType.SURVEY_DATASET_IMPORTED,
        entity_type=EntityType.SURVEY_DATASET,
        entity_id=dataset.id,
        title="Survey dataset imported",
        # Name and count only. Response text never enters an activity row.
        description=(
            f"Imported synthetic survey dataset '{dataset.name}' with "
            f"{len(rows)} response(s) for '{campaign.title}'."
        ),
    )
    db.commit()
    db.refresh(dataset)
    return dataset


# --- analysis ---------------------------------------------------------------


def _begin_analysis(db: Session, dataset_id: uuid.UUID) -> SurveyDataset:
    """Transaction 1: lock the dataset, check eligibility, mark it running.

    ``FOR UPDATE`` is what stops two concurrent requests both passing the
    eligibility check and producing two successful analyses of one dataset.
    """
    dataset = db.scalar(
        select(SurveyDataset).where(SurveyDataset.id == dataset_id).with_for_update()
    )
    if dataset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Survey dataset not found.")

    assert_campaign_id_mutable(db, dataset.campaign_id)

    if dataset.status is SurveyDatasetStatus.RUNNING:
        raise HTTPException(status.HTTP_409_CONFLICT, ANALYSIS_IN_PROGRESS_MESSAGE)
    if dataset.status is SurveyDatasetStatus.SUCCEEDED:
        # Never silently re-analyse: the stored labels are what a reviewer has
        # been correcting, and replacing them would discard that work.
        raise HTTPException(status.HTTP_409_CONFLICT, ALREADY_ANALYZED_MESSAGE)

    dataset.status = SurveyDatasetStatus.RUNNING
    dataset.started_at = _now()
    dataset.finished_at = None
    dataset.error_code = None
    dataset.error_message = None
    db.commit()
    db.refresh(dataset)
    return dataset


def _fail_analysis(db: Session, dataset: SurveyDataset, error: AnalyzerError) -> SurveyDataset:
    """Persist a sanitized failure with **no** partial classifications."""
    db.query(SurveyResponse).filter(SurveyResponse.dataset_id == dataset.id).update(
        {"model_sentiment": None, "model_confidence": None}, synchronize_session=False
    )
    dataset.status = SurveyDatasetStatus.FAILED
    dataset.error_code = error.error_code
    dataset.error_message = error.safe_message
    dataset.finished_at = _now()
    db.flush()

    record_event(
        db,
        campaign_id=dataset.campaign_id,
        event_type=ActivityEventType.SURVEY_ANALYSIS_FAILED,
        entity_type=EntityType.SURVEY_DATASET,
        entity_id=dataset.id,
        title="Survey analysis failed",
        description=f"Sentiment analysis of '{dataset.name}' did not complete.",
    )
    db.commit()
    db.refresh(dataset)
    return dataset


def _validate_predictions(predictions: object, *, expected: int) -> None:
    """Reject anything that could not be written as a complete result.

    Checked here rather than trusted from the Protocol, because the cost of a
    wrong answer is asymmetric: a mislabelled or partially labelled dataset
    reads as a finished analysis. Every rejection is an ``AnalyzerError``, so
    the caller's failure path handles it and the dataset stays retryable.
    """
    if not isinstance(predictions, list) or len(predictions) != expected:
        raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
    for prediction in predictions:
        if not isinstance(prediction, SentimentPrediction):
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
        if not isinstance(prediction.label, SentimentLabel):
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
        if not isinstance(prediction.confidence, (int, float)) or isinstance(
            prediction.confidence, bool
        ):
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
        if not 0.0 <= float(prediction.confidence) <= 1.0:
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)


def analyze_dataset(
    db: Session,
    dataset_id: uuid.UUID,
    analyzer: SentimentAnalyzer,
    settings: Settings | None = None,
) -> SurveyDataset:
    """Classify every response and persist the outcome atomically."""
    settings = settings or get_settings()
    dataset = _begin_analysis(db, dataset_id)

    # Read the texts, then close the transaction before classifying. Order is
    # by source_row so predictions align with rows deterministically.
    rows = list(
        db.scalars(
            select(SurveyResponse)
            .where(SurveyResponse.dataset_id == dataset.id)
            .order_by(SurveyResponse.source_row)
        ).all()
    )
    texts = [row.response_text for row in rows]
    row_ids = [row.id for row in rows]
    db.commit()  # end the read transaction; nothing is open across the call below

    # --- no transaction open across this call -------------------------------
    try:
        predictions = analyzer.classify(texts)
        _validate_predictions(predictions, expected=len(texts))
    except AnalyzerError as error:
        logger.warning(
            "Survey analysis failed (error_code=%s, dataset=%s, responses=%d)",
            error.error_code,
            dataset.id,
            len(texts),
        )
        return _fail_analysis(db, db.get(SurveyDataset, dataset.id), error)
    except Exception as exc:  # noqa: BLE001 - deliberately total; see below
        # An analyzer that raises something other than an AnalyzerError must
        # not strand the dataset. Without this, the exception escapes, the row
        # keeps `running`, and every later /analyze answers 409 — the dataset
        # becomes permanently unanalysable with no API path back. Reaching a
        # terminal, retryable state matters more than the exception's identity.
        #
        # The class name only: an unexpected exception from a tokenizer or a
        # model adapter routinely embeds the input that caused it.
        logger.error(
            "Survey analysis raised an unexpected error "
            "(error_code=%s, upstream=%s, dataset=%s, responses=%d)",
            AnalyzerInferenceError.error_code,
            type(exc).__name__,
            dataset.id,
            len(texts),
        )
        return _fail_analysis(
            db,
            db.get(SurveyDataset, dataset.id),
            AnalyzerInferenceError(AnalyzerInferenceError.safe_message),
        )

    # --- transaction 2: all labels and the terminal state, together ---------
    dataset = db.get(SurveyDataset, dataset_id)
    by_id = dict(zip(row_ids, predictions, strict=True))
    rows_to_label = db.scalars(
        select(SurveyResponse).where(SurveyResponse.dataset_id == dataset.id)
    ).all()
    if {row.id for row in rows_to_label} != set(by_id):
        # The row set moved between reading the texts and writing the labels.
        # Unreachable through the API today — responses are only created at
        # import and only removed by cascade — but writing `succeeded` here
        # could mean a row without a label, so it fails instead of guessing.
        error = AnalyzerOutputError(AnalyzerOutputError.safe_message)
        logger.error(
            "Survey response set changed during analysis (error_code=%s, dataset=%s)",
            error.error_code,
            dataset.id,
        )
        return _fail_analysis(db, dataset, error)

    for row in rows_to_label:
        prediction = by_id[row.id]
        row.model_sentiment = prediction.label
        row.model_confidence = prediction.confidence

    dataset.status = SurveyDatasetStatus.SUCCEEDED
    dataset.analyzer_provider = analyzer.provider_name
    dataset.analyzer_model = analyzer.model_name
    dataset.analysis_version = ANALYSIS_VERSION
    dataset.finished_at = _now()
    db.flush()

    record_event(
        db,
        campaign_id=dataset.campaign_id,
        event_type=ActivityEventType.SURVEY_ANALYSIS_SUCCEEDED,
        entity_type=EntityType.SURVEY_DATASET,
        entity_id=dataset.id,
        title="Survey analysis completed",
        description=(
            f"Classified {len(predictions)} response(s) in '{dataset.name}' "
            f"using the {analyzer.provider_name} analyzer."
        ),
    )
    db.commit()
    db.refresh(dataset)
    return dataset


# --- deletion ---------------------------------------------------------------


def assert_deletable(db: Session, dataset: SurveyDataset) -> None:
    """The single place that decides whether a dataset may be removed.

    Separated from :func:`delete_dataset` so every rule lands here rather than
    being duplicated across the route, the service, and whatever calls it next.
    Phase 4 added the showcase check here, as planned, rather than as a second
    code path.

    Order matters: protection is checked before state, so a showcase dataset
    reports "read-only" rather than "currently being analysed".
    """
    assert_campaign_id_mutable(db, dataset.campaign_id)
    if dataset.status is SurveyDatasetStatus.RUNNING:
        raise HTTPException(status.HTTP_409_CONFLICT, DELETE_WHILE_RUNNING_MESSAGE)


def delete_dataset(db: Session, dataset_id: uuid.UUID) -> None:
    """Delete one dataset and everything owned exclusively by it.

    The row is locked before the eligibility check, exactly as
    :func:`_begin_analysis` does, so a delete and an analysis cannot interleave:
    whichever takes the lock first commits, and the other sees the committed
    outcome — a `404` if the delete won, a `409` if the analysis did.

    Responses (and with them every model label, confidence, and human
    correction, which are columns on those rows) go via ``ON DELETE CASCADE``
    plus the ORM's ``delete-orphan``. The campaign is untouched: the cascade
    runs from campaign to dataset, never the other way.

    One activity event is retained. It keeps its ``campaign_id`` — unlike a
    campaign deletion, the campaign still exists and the event should still
    link to it — and records the dataset name and counts only, never response
    text.
    """
    dataset = db.scalar(
        select(SurveyDataset).where(SurveyDataset.id == dataset_id).with_for_update()
    )
    if dataset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Survey dataset not found.")

    assert_deletable(db, dataset)

    name = dataset.name
    campaign_id = dataset.campaign_id
    response_count = dataset.response_count
    corrected = (
        db.scalar(
            select(func.count())
            .select_from(SurveyResponse)
            .where(
                SurveyResponse.dataset_id == dataset.id,
                SurveyResponse.human_sentiment.is_not(None),
            )
        )
        or 0
    )

    db.delete(dataset)
    db.flush()

    record_event(
        db,
        campaign_id=campaign_id,
        event_type=ActivityEventType.SURVEY_DATASET_DELETED,
        entity_type=EntityType.SURVEY_DATASET,
        entity_id=dataset_id,
        title="Survey dataset deleted",
        description=(
            f"Deleted synthetic survey dataset '{name}' with {response_count} response(s) "
            f"and {corrected} human correction(s)."
        ),
    )
    db.commit()


# --- reads and aggregation --------------------------------------------------


def get_dataset_or_404(db: Session, dataset_id: uuid.UUID) -> SurveyDataset:
    dataset = db.scalar(
        select(SurveyDataset)
        .where(SurveyDataset.id == dataset_id)
        .options(selectinload(SurveyDataset.responses))
    )
    if dataset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Survey dataset not found.")
    return dataset


def list_datasets(
    db: Session, campaign_id: uuid.UUID, *, limit: int, offset: int
) -> tuple[list[SurveyDataset], int]:
    base = select(SurveyDataset).where(SurveyDataset.campaign_id == campaign_id)
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    datasets = list(
        db.scalars(
            base.order_by(SurveyDataset.created_at.desc(), SurveyDataset.id.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
    return datasets, total


def _breakdown(labels: list[SentimentLabel | None]) -> SentimentBreakdown:
    """Counts and percentages over a label list.

    Percentages use the **labelled** count as the denominator, so an
    unanalysed dataset reports 0.0 rather than dividing by zero, and a
    partially readable dataset does not silently understate every class.
    """
    counts = dict.fromkeys(SentimentLabel, 0)
    unlabelled = 0
    for label in labels:
        if label is None:
            unlabelled += 1
        else:
            counts[label] += 1

    labelled = sum(counts.values())

    def pct(value: int) -> float:
        return round(value * 100 / labelled, 1) if labelled else 0.0

    return SentimentBreakdown(
        positive=counts[SentimentLabel.POSITIVE],
        neutral=counts[SentimentLabel.NEUTRAL],
        negative=counts[SentimentLabel.NEGATIVE],
        unlabelled=unlabelled,
        positive_pct=pct(counts[SentimentLabel.POSITIVE]),
        neutral_pct=pct(counts[SentimentLabel.NEUTRAL]),
        negative_pct=pct(counts[SentimentLabel.NEGATIVE]),
    )


def aggregate(dataset: SurveyDataset) -> dict:
    """Derive every aggregate from the dataset's own rows."""
    responses = dataset.responses
    model_labels = [row.model_sentiment for row in responses]
    effective_labels = [row.effective_sentiment for row in responses]
    confidences = [row.model_confidence for row in responses if row.model_confidence is not None]

    return {
        "model_distribution": _breakdown(model_labels),
        "effective_distribution": _breakdown(effective_labels),
        "total_responses": len(responses),
        "corrected_count": sum(1 for row in responses if row.human_sentiment is not None),
        "average_model_confidence": (
            round(sum(confidences) / len(confidences), 4) if confidences else None
        ),
    }


def require_configured_analyzer() -> SentimentAnalyzer:
    """Resolve the analyzer, translating an unconfigured one into a 503.

    Called before a dataset transitions to ``running``, so a misconfigured
    deployment never strands one mid-analysis.
    """
    from app.survey.analyzer import AnalyzerNotConfiguredError
    from app.survey.factory import get_analyzer

    try:
        return get_analyzer()
    except AnalyzerNotConfiguredError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, exc.safe_message) from None
