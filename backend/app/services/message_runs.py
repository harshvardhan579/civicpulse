"""Message Studio run services.

This module owns every transaction boundary in the feature, and the boundaries
are the point:

1. a short write transaction creates the run and commits;
2. the provider is called with **no transaction open**;
3. a second short write transaction persists the outcome.

``app.ai.workflow`` cannot break that arrangement because it never receives a
session. What it returns is a plain result object this module translates into
rows.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import cast

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.ai.contracts import InputSnapshotV1, ProviderMetadataV1, SnapshotSegmentV1
from app.ai.provider import MessageProvider, ProviderNotConfiguredError, segment_ref
from app.ai.schema_registry import (
    SchemaPayloadError,
    UnknownSchemaVersionError,
    dump_versioned,
    parse_versioned,
)
from app.ai.versions import PROMPT_VERSION, SCHEMA_VERSION
from app.ai.workflow import WorkflowResult, run_message_workflow
from app.core.config import Settings, get_settings
from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.models.enums import ActivityEventType, EntityType, MessageRunStatus
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from app.schemas.message_run import MessageRunCreate
from app.services.activity import record_event
from app.services.protection import assert_campaign_id_mutable, assert_campaign_mutable

logger = logging.getLogger(__name__)

SYNTHETIC_DECLARATION = (
    "All campaign briefs, audience segments, and generated messages in CivicPulse are "
    "fictional and synthetic. No real voter data is used, and no message is ever sent, "
    "published, or represented as real campaign material."
)

_RETRYABLE_TERMINAL = frozenset({MessageRunStatus.FAILED, MessageRunStatus.PARTIAL})

RETRY_ALREADY_EXISTS_MESSAGE = (
    "This run has already been retried. Retry its replacement instead, so attempts "
    "form a single ordered chain."
)

RETRY_INPUTS_UNAVAILABLE_MESSAGE = (
    "The original inputs for this run are no longer available, so it cannot be retried "
    "exactly as it ran. Start a new message run instead."
)

STORED_PAYLOAD_ERROR_MESSAGE = (
    "This message run's stored data could not be read in a format this version "
    "understands, so it cannot be displayed."
)


def _now() -> datetime:
    return datetime.now(UTC)


def _parse_snapshot(run: MessageRun) -> InputSnapshotV1:
    """Read a run's frozen envelope through the version registry.

    Never ``InputSnapshotV1.model_validate`` directly: that would bypass
    version dispatch and happily read a payload written under a future schema.

    An unreadable snapshot is a stored-integrity problem, so it becomes the
    same fixed sanitized 500 the read path returns — and, because this runs
    before any row is created, a retry of a corrupt run writes nothing.
    """
    try:
        return cast(InputSnapshotV1, parse_versioned("input_snapshot", run.input_snapshot))
    except (SchemaPayloadError, UnknownSchemaVersionError) as exc:
        # Kind and exception class only; the payload itself never reaches a log.
        logger.error("Unreadable stored input_snapshot on a message run (%s)", type(exc).__name__)
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR, STORED_PAYLOAD_ERROR_MESSAGE
        ) from None


def _require_snapshot_still_resolvable(
    db: Session, source: MessageRun, snapshot: InputSnapshotV1
) -> None:
    """Refuse a retry whose original segments no longer resolve.

    The snapshot preserves the *content*, but a run still has to attach its
    variants to real segment rows. If one was deleted or moved to another
    campaign, an honest retry is impossible — better a clear 409 than a run
    that silently drops a segment or writes a dangling id.
    """
    if snapshot.campaign_id != source.campaign_id:
        raise HTTPException(status.HTTP_409_CONFLICT, RETRY_INPUTS_UNAVAILABLE_MESSAGE)

    if db.get(Campaign, source.campaign_id) is None:
        raise HTTPException(status.HTTP_409_CONFLICT, RETRY_INPUTS_UNAVAILABLE_MESSAGE)

    wanted = [segment.segment_id for segment in snapshot.segments]
    still_present = set(
        db.scalars(
            select(AudienceSegment.id).where(
                AudienceSegment.campaign_id == source.campaign_id,
                AudienceSegment.id.in_(wanted),
            )
        ).all()
    )
    if still_present != set(wanted):
        raise HTTPException(status.HTTP_409_CONFLICT, RETRY_INPUTS_UNAVAILABLE_MESSAGE)


def is_stale(
    run: MessageRun, settings: Settings | None = None, now: datetime | None = None
) -> bool:
    """True when a ``running`` run has outlived its staleness window.

    Computed on read and never written. A process killed mid-run leaves a row
    that nothing will ever finish; reporting that as stale lets the client
    offer a retry without a GET quietly mutating the database.
    """
    if run.status is not MessageRunStatus.RUNNING:
        return False
    settings = settings or get_settings()
    cutoff = (now or _now()) - timedelta(minutes=settings.llm_run_stale_minutes)
    return run.started_at < cutoff


def _resolve_segments(
    db: Session, campaign: Campaign, segment_ids: list[uuid.UUID]
) -> list[AudienceSegment]:
    """Load the requested segments, refusing any that are not this campaign's.

    The error names a count and nothing else. Saying "segment X was not found"
    would confirm or deny that X exists under some other campaign, which is the
    same leak ``get_segment_or_404`` avoids by returning 404 rather than 403.
    """
    rows = db.scalars(
        select(AudienceSegment).where(
            AudienceSegment.campaign_id == campaign.id,
            AudienceSegment.id.in_(segment_ids),
        )
    ).all()
    found = {segment.id: segment for segment in rows}

    if len(found) != len(segment_ids):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"{len(segment_ids) - len(found)} of {len(segment_ids)} requested audience "
            "segments are not available on this campaign.",
        )
    # Request order, so segment_1 always means the first id the caller sent.
    return [found[segment_id] for segment_id in segment_ids]


def build_snapshot(
    campaign: Campaign, segments: list[AudienceSegment], payload: MessageRunCreate
) -> InputSnapshotV1:
    """Freeze this run's provenance envelope.

    Holds the model-visible values *and* the internal campaign/segment UUIDs.
    The model-visible projection is ``build_context_block(snapshot)``, which
    excludes every UUID — the snapshot itself is not the prompt.
    """
    return InputSnapshotV1(
        campaign_id=campaign.id,
        campaign_title=campaign.title,
        issue_area=campaign.issue_area,
        jurisdiction=campaign.jurisdiction,
        objective=campaign.objective,
        background=campaign.background,
        proposed_action=campaign.proposed_action,
        key_facts=list(campaign.key_facts),
        guardrails=list(campaign.guardrails),
        segments=[
            SnapshotSegmentV1(
                ref=segment_ref(position),
                segment_id=segment.id,
                name=segment.name,
                perspective=segment.perspective,
                priorities=list(segment.priorities),
                concerns=list(segment.concerns),
                information_needs=list(segment.information_needs),
            )
            for position, segment in enumerate(segments, start=1)
        ],
        channel=payload.channel,
        message_objective=payload.objective,
        guidance=payload.guidance,
        synthetic_declaration=SYNTHETIC_DECLARATION,
    )


def _fail_stale_source(db: Session, source: MessageRun) -> None:
    """Mark an abandoned ``running`` run failed, with its one failure event.

    Called inside the retry's own write transaction so the source is closed out
    and the replacement is created atomically — there is never a moment where
    both are ``running``.
    """
    source.status = MessageRunStatus.FAILED
    source.error_code = "interrupted"
    source.error_message = "This run was interrupted before it finished and has been closed out."
    source.finished_at = _now()
    db.flush()
    record_event(
        db,
        campaign_id=source.campaign_id,
        event_type=ActivityEventType.MESSAGE_RUN_FAILED,
        entity_type=EntityType.MESSAGE_RUN,
        entity_id=source.id,
        title="Message run failed",
        description="A message generation run was interrupted before it finished.",
    )


def _start_run(
    db: Session,
    campaign: Campaign,
    payload: MessageRunCreate,
    snapshot: InputSnapshotV1,
    provider: MessageProvider,
    *,
    retry_of: MessageRun | None = None,
    stale_source: MessageRun | None = None,
) -> MessageRun:
    """Transaction 1: create the run as ``running`` and commit."""
    if stale_source is not None:
        _fail_stale_source(db, stale_source)

    run = MessageRun(
        campaign_id=campaign.id,
        retry_of_run_id=retry_of.id if retry_of else None,
        status=MessageRunStatus.RUNNING,
        channel=payload.channel,
        objective=payload.objective,
        guidance=payload.guidance,
        variants_per_segment=payload.variants_per_segment,
        input_snapshot=dump_versioned(snapshot),
        # A valid, versioned ProviderMetadataV1 from the moment the row exists.
        # A bare {} declares no schema_version, and every read dispatches on
        # one — so an unversioned placeholder would make a freshly created run
        # unreadable until it finished.
        provider_metadata=dump_versioned(
            ProviderMetadataV1(
                provider=provider.provider_name,
                model=provider.model_name,
                provider_call_count=0,
            )
        ),
        provider=provider.provider_name,
        model=provider.model_name,
        prompt_version=PROMPT_VERSION,
        schema_version=SCHEMA_VERSION,
        started_at=_now(),
        is_synthetic=True,
    )
    db.add(run)
    db.flush()

    record_event(
        db,
        campaign_id=campaign.id,
        event_type=ActivityEventType.MESSAGE_RUN_CREATED,
        entity_type=EntityType.MESSAGE_RUN,
        entity_id=run.id,
        title="Message run started",
        description=(
            f"Started a synthetic message run for '{campaign.title}' across "
            f"{len(snapshot.segments)} audience segment(s)."
        ),
    )

    # Commit before any provider call. Everything after this point runs with no
    # transaction open, which is the whole reason this function ends here.
    db.commit()
    return run


def _persist_outcome(
    db: Session, run: MessageRun, campaign_title: str, result: WorkflowResult
) -> MessageRun:
    """Transaction 2: persist variants, metadata, terminal state, and one event."""
    for draft in result.drafts:
        db.add(
            MessageVariant(
                run_id=run.id,
                audience_segment_id=draft.segment_id,
                segment_name_snapshot=draft.segment_name,
                variant_index=draft.variant_index,
                workflow_status=draft.workflow_status,
                original_text=draft.original_text,
                original_rationale=draft.original_rationale,
                critique=dump_versioned(draft.critique) if draft.critique else None,
                revision_requested=draft.revision_requested,
                revision_reason=draft.revision_reason,
                revised_text=draft.revised_text,
                original_claim_scan=dump_versioned(draft.original_claim_scan),
                revised_claim_scan=(
                    dump_versioned(draft.revised_claim_scan) if draft.revised_claim_scan else None
                ),
            )
        )

    run.status = result.status
    run.finished_at = _now()
    run.error_code = result.error_code
    run.error_message = result.error_message
    if result.provider_metadata is not None:
        run.provider_metadata = dump_versioned(result.provider_metadata)
    db.flush()

    if result.status is MessageRunStatus.FAILED:
        record_event(
            db,
            campaign_id=run.campaign_id,
            event_type=ActivityEventType.MESSAGE_RUN_FAILED,
            entity_type=EntityType.MESSAGE_RUN,
            entity_id=run.id,
            title="Message run failed",
            description=(
                f"A synthetic message run for '{campaign_title}' did not complete. "
                "No variants were produced."
            ),
        )
    else:
        # One event covers succeeded and partial; the description carries the
        # difference so the feed stays honest without a seventh event type.
        detail = (
            f"produced {len(result.drafts)} variant(s)"
            if result.status is MessageRunStatus.SUCCEEDED
            else f"produced {len(result.drafts)} variant(s) before a stage could not complete"
        )
        record_event(
            db,
            campaign_id=run.campaign_id,
            event_type=ActivityEventType.MESSAGE_RUN_COMPLETED,
            entity_type=EntityType.MESSAGE_RUN,
            entity_id=run.id,
            title="Message run completed",
            description=f"A synthetic message run for '{campaign_title}' {detail}.",
        )

    db.commit()
    return run


def create_run(
    db: Session,
    campaign: Campaign,
    payload: MessageRunCreate,
    provider: MessageProvider,
    *,
    snapshot: InputSnapshotV1 | None = None,
    retry_of: MessageRun | None = None,
    stale_source: MessageRun | None = None,
) -> MessageRun:
    """Create and execute one run, returning it in its terminal state.

    ``snapshot`` is supplied by retry, which must reuse the source run's frozen
    envelope rather than rebuild one from rows that may have been edited since.
    A fresh run leaves it ``None`` and builds from live campaign data.
    """
    assert_campaign_mutable(campaign)

    if snapshot is None:
        segments = _resolve_segments(db, campaign, payload.segment_ids)
        snapshot = build_snapshot(campaign, segments, payload)
    campaign_title = campaign.title

    try:
        run = _start_run(
            db,
            campaign,
            payload,
            snapshot,
            provider,
            retry_of=retry_of,
            stale_source=stale_source,
        )
    except IntegrityError as exc:
        # The unique retry-child index fired: another request created the
        # replacement between our check and our insert. Same outcome as the
        # explicit pre-check, so the caller sees one consistent message.
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, RETRY_ALREADY_EXISTS_MESSAGE) from exc

    # --- no transaction open across this call -------------------------------
    result = run_message_workflow(
        snapshot, provider, variants_per_segment=payload.variants_per_segment
    )

    if result.provider_metadata is None:  # pragma: no cover - defensive
        result.provider_metadata = ProviderMetadataV1(
            provider=provider.provider_name, model=provider.model_name
        )

    return _persist_outcome(db, run, campaign_title, result)


def get_run_or_404(db: Session, run_id: uuid.UUID) -> MessageRun:
    """Fetch one run with its variants eagerly loaded."""
    run = db.scalar(
        select(MessageRun).where(MessageRun.id == run_id).options(selectinload(MessageRun.variants))
    )
    if run is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message run not found.")
    return run


def list_runs(
    db: Session, campaign_id: uuid.UUID, *, limit: int, offset: int
) -> tuple[list[MessageRun], int]:
    """One page of a campaign's runs, newest first."""
    base = select(MessageRun).where(MessageRun.campaign_id == campaign_id)
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    runs = list(
        db.scalars(
            base.options(selectinload(MessageRun.variants))
            .order_by(MessageRun.created_at.desc(), MessageRun.id.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
    return runs, total


def prepare_retry(
    db: Session, run_id: uuid.UUID
) -> tuple[MessageRun, MessageRunCreate, InputSnapshotV1, MessageRun | None]:
    """Lock ``run_id``, validate that it may be retried, and reuse its snapshot.

    The source row is locked ``FOR UPDATE`` for the rest of the write
    transaction, so two concurrent retries of one run cannot both pass the
    eligibility check, and a stale source cannot receive two ``interrupted``
    transitions.

    The returned payload and snapshot come from the **source run's frozen
    envelope**, never from live campaign or segment rows: a retry that rebuilt
    its inputs would silently retry something other than what failed if anyone
    edited the brief in between.

    Returns the locked source, the reconstructed payload, the preserved
    snapshot, and — when the source was a stale ``running`` run — that run, so
    the caller closes it out in the same transaction that creates its
    replacement.
    """
    source = db.scalar(select(MessageRun).where(MessageRun.id == run_id).with_for_update())
    if source is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message run not found.")

    # Checked here as well as in create_run: prepare_retry writes to the source
    # row (an `interrupted` transition) before create_run is ever reached.
    assert_campaign_id_mutable(db, source.campaign_id)

    stale_source: MessageRun | None = None
    if source.status is MessageRunStatus.RUNNING:
        if not is_stale(source):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "This run is still in progress. Wait for it to finish before retrying.",
            )
        stale_source = source
    elif source.status not in _RETRYABLE_TERMINAL:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Only a failed, partial, or interrupted run can be retried.",
        )

    # At most one direct retry child. Retrying a failed retry extends a chain;
    # sibling attempts of one source would be unorderable and ambiguous.
    existing_child = db.scalar(select(MessageRun.id).where(MessageRun.retry_of_run_id == source.id))
    if existing_child is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, RETRY_ALREADY_EXISTS_MESSAGE)

    snapshot = _parse_snapshot(source)
    _require_snapshot_still_resolvable(db, source, snapshot)

    payload = MessageRunCreate(
        segment_ids=[segment.segment_id for segment in snapshot.segments],
        # Taken from the snapshot, not the run columns, so the retry's
        # top-level fields cannot disagree with the context it will actually
        # send to the provider.
        channel=snapshot.channel,
        objective=snapshot.message_objective,
        variants_per_segment=source.variants_per_segment,
        guidance=snapshot.guidance,
    )
    return source, payload, snapshot, stale_source


def require_configured_provider() -> MessageProvider:
    """Resolve the provider, translating an unconfigured one into a 503.

    Called before any row is written, so an unconfigured deployment cannot
    leave a half-created run behind.
    """
    from app.ai.factory import get_provider

    try:
        return get_provider()
    except ProviderNotConfiguredError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, exc.safe_message) from None
