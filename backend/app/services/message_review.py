"""Human review of generated message variants.

Three actions, each preserving everything underneath it. An edit writes a third
text field rather than replacing either AI stage, and it resets the review to
``pending`` — an edited message has not been approved yet, and recording
otherwise would misrepresent a human decision.

A no-op review (approving an already-approved variant, saving an edit identical
to what is stored) changes nothing and emits nothing, matching the Phase 1 rule
that activity records real changes only.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import (
    ActivityEventType,
    EntityType,
    MessageRunStatus,
    VariantReviewStatus,
)
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from app.schemas.message_run import (
    VariantApproveRequest,
    VariantEditRequest,
    VariantRejectRequest,
)
from app.services.activity import record_event
from app.services.protection import assert_campaign_id_mutable

_REVIEWABLE_RUN_STATES = frozenset({MessageRunStatus.SUCCEEDED, MessageRunStatus.PARTIAL})

_DECISION_EVENTS = {
    VariantReviewStatus.APPROVED: (
        ActivityEventType.MESSAGE_VARIANT_APPROVED,
        "Message variant approved",
    ),
    VariantReviewStatus.REJECTED: (
        ActivityEventType.MESSAGE_VARIANT_REJECTED,
        "Message variant rejected",
    ),
}


def _now() -> datetime:
    return datetime.now(UTC)


def get_variant_or_404(db: Session, run_id: uuid.UUID, variant_id: uuid.UUID) -> MessageVariant:
    """Fetch a variant, refusing one scoped to a different run.

    404 rather than 403 for a variant that exists under another run, so the API
    never confirms its existence outside the run being addressed — the same
    posture as ``get_segment_or_404``.
    """
    variant = db.scalar(
        select(MessageVariant).where(
            MessageVariant.id == variant_id, MessageVariant.run_id == run_id
        )
    )
    if variant is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message variant not found.")
    return variant


def _require_reviewable(run: MessageRun) -> None:
    if run.status not in _REVIEWABLE_RUN_STATES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Only variants from a completed or partial run can be reviewed.",
        )


def _describe(variant: MessageVariant, run: MessageRun) -> str:
    """Activity text that identifies the variant without quoting its content.

    Message text — generated or human-edited — never enters an activity
    description. The feed is a log of what happened, not a copy of the content.
    """
    return (
        f"Variant {variant.variant_index} for audience segment "
        f"'{variant.segment_name_snapshot}' in a synthetic message run."
    )


def set_decision(
    db: Session,
    run: MessageRun,
    variant: MessageVariant,
    payload: VariantApproveRequest | VariantRejectRequest,
) -> MessageVariant:
    """Approve or reject a variant, recording one event only if it changed."""
    assert_campaign_id_mutable(db, run.campaign_id)
    _require_reviewable(run)

    decision = (
        VariantReviewStatus.APPROVED
        if payload.action == "approve"
        else VariantReviewStatus.REJECTED
    )

    if variant.review_status is decision:
        # No-op: nothing changed, so nothing is written and nothing is logged.
        return variant

    variant.review_status = decision
    variant.reviewed_at = _now()
    db.flush()

    event_type, title = _DECISION_EVENTS[decision]
    record_event(
        db,
        campaign_id=run.campaign_id,
        event_type=event_type,
        entity_type=EntityType.MESSAGE_VARIANT,
        entity_id=variant.id,
        title=title,
        description=_describe(variant, run),
    )
    db.commit()
    db.refresh(variant)
    return variant


def apply_edit(
    db: Session, run: MessageRun, variant: MessageVariant, payload: VariantEditRequest
) -> MessageVariant:
    """Store a human edit alongside — never over — the AI output."""
    assert_campaign_id_mutable(db, run.campaign_id)
    _require_reviewable(run)

    edited = payload.human_edited_text.strip()
    if variant.human_edited_text == edited:
        return variant

    variant.human_edited_text = edited
    variant.edited_at = _now()
    # An edit invalidates any prior decision: what was approved is not what is
    # now on screen, so the reviewer is asked to decide again.
    variant.review_status = VariantReviewStatus.PENDING
    variant.reviewed_at = None
    db.flush()

    record_event(
        db,
        campaign_id=run.campaign_id,
        event_type=ActivityEventType.MESSAGE_VARIANT_EDITED,
        entity_type=EntityType.MESSAGE_VARIANT,
        entity_id=variant.id,
        title="Message variant edited",
        description=_describe(variant, run),
    )
    db.commit()
    db.refresh(variant)
    return variant
