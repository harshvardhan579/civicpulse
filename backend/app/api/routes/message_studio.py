"""AI Message Studio endpoints.

There is deliberately **no DELETE for a run**. The point of the feature is an
inspectable AI-and-human trace, and a delete button is the fastest way to lose
one. Campaign deletion still cascades, consistent with the Phase 1 domain
model.

There is also no write endpoint for a variant's generated content: variants
exist only as workflow output. A client can review them, never author them.
"""

from __future__ import annotations

import logging
import uuid
from typing import Annotated

from fastapi import APIRouter, Body, HTTPException, Path, Query, status

from app.ai.schema_registry import (
    SchemaPayloadError,
    UnknownSchemaVersionError,
    dump_versioned,
    parse_versioned,
)
from app.ai.versions import MAX_PROVIDER_CALLS, PROMPT_VERSION, SCHEMA_VERSION
from app.core.config import LLMProvider, get_settings
from app.db.session import SessionDep
from app.models.enums import MessageChannel, MessageObjective
from app.schemas.common import ErrorResponse
from app.schemas.message_run import (
    MessageRunCreate,
    MessageRunDetail,
    MessageRunListResponse,
    MessageRunSummary,
    MessageStudioConfigResponse,
    MessageVariantResponse,
    VariantEditRequest,
    VariantReviewRequest,
)
from app.services import campaigns as campaign_service
from app.services import message_review, message_runs

logger = logging.getLogger(__name__)

studio_router = APIRouter(prefix="/message-studio", tags=["message studio"])
runs_router = APIRouter(prefix="/message-runs", tags=["message studio"])
campaign_runs_router = APIRouter(prefix="/campaigns", tags=["message studio"])

CampaignId = Annotated[uuid.UUID, Path(description="Campaign identifier.")]
RunId = Annotated[uuid.UUID, Path(description="Message run identifier.")]
VariantId = Annotated[uuid.UUID, Path(description="Message variant identifier.")]


def _validated(kind: str, payload: object) -> dict:
    """Read one stored JSON payload through the version registry.

    Returns the *normalised dump of the validated contract* rather than the raw
    JSONB dictionary, so a response can never contain a field the contract does
    not define — the registry is only meaningful if reads actually go through
    it.

    A payload that is missing, unversioned, of an unknown version, or malformed
    is a stored-integrity problem. It surfaces as one fixed sanitized 500: the
    raw payload, the database detail, and the traceback all stay server-side.
    """
    try:
        return dump_versioned(parse_versioned(kind, payload))
    except (SchemaPayloadError, UnknownSchemaVersionError) as exc:
        # Kind only — never the payload, which is exactly the material that
        # must not reach a client.
        logger.error("Unreadable stored %s payload on a message run (%s)", kind, type(exc).__name__)
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            message_runs.STORED_PAYLOAD_ERROR_MESSAGE,
        ) from None


def _to_summary(run, *, stale: bool | None = None) -> MessageRunSummary:
    return MessageRunSummary(
        **{
            field: getattr(run, field)
            for field in MessageRunSummary.model_fields
            if field not in {"variant_count", "is_stale"}
        },
        variant_count=len(run.variants),
        is_stale=message_runs.is_stale(run) if stale is None else stale,
    )


def _to_variant(variant) -> MessageVariantResponse:
    """Build a variant response with every stored payload validated on read."""
    response = MessageVariantResponse.model_validate(variant)
    return response.model_copy(
        update={
            "critique": (
                _validated("critique", variant.critique) if variant.critique is not None else None
            ),
            "original_claim_scan": _validated("claim_scan", variant.original_claim_scan),
            "revised_claim_scan": (
                _validated("claim_scan", variant.revised_claim_scan)
                if variant.revised_claim_scan is not None
                else None
            ),
        }
    )


def _to_detail(run) -> MessageRunDetail:
    return MessageRunDetail(
        **_to_summary(run).model_dump(),
        guidance=run.guidance,
        input_snapshot=_validated("input_snapshot", run.input_snapshot),
        provider_metadata=_validated("provider_metadata", run.provider_metadata),
        variants=[_to_variant(variant) for variant in run.variants],
    )


@studio_router.get(
    "/config",
    response_model=MessageStudioConfigResponse,
    summary="Message Studio availability and limits",
)
def get_config() -> MessageStudioConfigResponse:
    """Report whether the studio is usable, and under what limits.

    Carries no key, no key prefix, and no key length — only a boolean. A client
    must be able to render "not configured" without learning anything about the
    secret that is missing.
    """
    settings = get_settings()
    return MessageStudioConfigResponse(
        provider=settings.llm_provider.value,
        model=settings.llm_model if settings.llm_provider is LLMProvider.OPENAI else "",
        configured=settings.message_studio_configured,
        is_deterministic_demo=settings.llm_provider is LLMProvider.FAKE,
        channels=list(MessageChannel),
        objectives=list(MessageObjective),
        max_segments_per_run=settings.llm_max_segments_per_run,
        max_variants_per_segment=settings.llm_max_variants_per_segment,
        max_provider_calls_per_run=MAX_PROVIDER_CALLS,
        prompt_version=PROMPT_VERSION,
        schema_version=SCHEMA_VERSION,
    )


@campaign_runs_router.get(
    "/{campaign_id}/message-runs",
    response_model=MessageRunListResponse,
    summary="List a campaign's message runs",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def list_campaign_runs(
    campaign_id: CampaignId,
    db: SessionDep,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MessageRunListResponse:
    """Newest first. This read never writes, including for stale runs."""
    campaign_service.get_campaign_or_404(db, campaign_id)
    runs, total = message_runs.list_runs(db, campaign_id, limit=limit, offset=offset)
    return MessageRunListResponse(
        items=[_to_summary(run) for run in runs], total=total, limit=limit, offset=offset
    )


@campaign_runs_router.post(
    "/{campaign_id}/message-runs",
    response_model=MessageRunDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Generate, critique, and boundedly revise message variants",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "Invalid segments or inputs."},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"model": ErrorResponse},
    },
)
def create_message_run(
    campaign_id: CampaignId, payload: MessageRunCreate, db: SessionDep
) -> MessageRunDetail:
    """Run the workflow and return the run in its terminal state.

    A ``failed`` or ``partial`` run is still a ``201``: the run resource was
    created and is the honest record of what happened. Only a provider that is
    not configured at all fails earlier, with ``503`` and no row written.
    """
    provider = message_runs.require_configured_provider()
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    run = message_runs.create_run(db, campaign, payload, provider)
    return _to_detail(message_runs.get_run_or_404(db, run.id))


@runs_router.get(
    "/{run_id}",
    response_model=MessageRunDetail,
    summary="Get a message run with its full trace",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def get_message_run(run_id: RunId, db: SessionDep) -> MessageRunDetail:
    """Read-only. A stale run is reported via ``is_stale``, never mutated here."""
    return _to_detail(message_runs.get_run_or_404(db, run_id))


@runs_router.post(
    "/{run_id}/retry",
    response_model=MessageRunDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Retry a failed, partial, or interrupted run",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"model": ErrorResponse},
    },
)
def retry_message_run(run_id: RunId, db: SessionDep) -> MessageRunDetail:
    """Create a **new** run linked to the source; never mutate a terminal source.

    The replacement reuses the source's frozen input snapshot exactly, so a
    campaign edited between attempts does not change what is being retried.
    The source row is locked ``FOR UPDATE`` while eligibility is checked, and a
    run may have at most one direct retry child — retrying a failed retry
    extends a chain rather than creating siblings.

    When the source is a stale ``running`` run, it is closed out as
    ``interrupted`` in the same write transaction that creates the replacement,
    so the two are never both running.
    """
    provider = message_runs.require_configured_provider()
    source, payload, snapshot, stale_source = message_runs.prepare_retry(db, run_id)
    campaign = campaign_service.get_campaign_or_404(db, source.campaign_id)

    run = message_runs.create_run(
        db,
        campaign,
        payload,
        provider,
        snapshot=snapshot,
        retry_of=source,
        stale_source=stale_source,
    )
    return _to_detail(message_runs.get_run_or_404(db, run.id))


@runs_router.patch(
    "/{run_id}/variants/{variant_id}",
    response_model=MessageVariantResponse,
    summary="Approve, reject, or edit a variant",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
        status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "Ambiguous or invalid action."},
    },
)
def review_message_variant(
    run_id: RunId,
    variant_id: VariantId,
    payload: Annotated[VariantReviewRequest, Body()],
    db: SessionDep,
) -> MessageVariantResponse:
    """One discriminated action per request, so intent is never ambiguous."""
    run = message_runs.get_run_or_404(db, run_id)
    variant = message_review.get_variant_or_404(db, run_id, variant_id)

    if isinstance(payload, VariantEditRequest):
        updated = message_review.apply_edit(db, run, variant, payload)
    else:
        updated = message_review.set_decision(db, run, variant, payload)

    return MessageVariantResponse.model_validate(updated)
