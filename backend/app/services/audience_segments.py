"""Audience-segment domain services.

An audience segment is a synthetic perspective belonging to exactly one
campaign. Every mutation here runs inside the caller's existing transaction
and only commits once its own validation (including the case-insensitive
uniqueness check) has passed.
"""

from __future__ import annotations

import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.models.enums import ActivityEventType, EntityType
from app.schemas.audience_segment import AudienceSegmentCreate, AudienceSegmentUpdate
from app.services.activity import record_event
from app.services.errors import commit_or_conflict
from app.services.protection import assert_campaign_mutable


def _check_unique_name(
    db: Session,
    campaign_id: uuid.UUID,
    name: str,
    *,
    exclude_segment_id: uuid.UUID | None = None,
) -> None:
    """Raise 409 if another segment in this campaign already has this name.

    Comparison is case-insensitive: "Transit Riders" conflicts with
    "transit riders". The database also enforces this via a functional unique
    index — this pre-check exists to return a clean error before that.
    """
    query = select(AudienceSegment.id).where(
        AudienceSegment.campaign_id == campaign_id,
        func.lower(AudienceSegment.name) == name.lower(),
    )
    if exclude_segment_id is not None:
        query = query.where(AudienceSegment.id != exclude_segment_id)

    if db.scalars(query).first() is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"An audience segment named '{name}' already exists for this campaign.",
        )


def list_segments(db: Session, campaign: Campaign) -> list[AudienceSegment]:
    """Return a campaign's segments in creation order."""
    query = (
        select(AudienceSegment)
        .where(AudienceSegment.campaign_id == campaign.id)
        .order_by(AudienceSegment.created_at, AudienceSegment.id)
    )
    return list(db.scalars(query).all())


def get_segment_or_404(
    db: Session, campaign_id: uuid.UUID, segment_id: uuid.UUID
) -> AudienceSegment:
    """Fetch a segment, refusing access if it belongs to a different campaign.

    Returning 404 (rather than 403) for a segment that exists but is scoped to
    another campaign avoids confirming or denying its existence there.
    """
    segment = db.get(AudienceSegment, segment_id)
    if segment is None or segment.campaign_id != campaign_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Audience segment not found.")
    return segment


def add_segment(db: Session, campaign: Campaign, payload: AudienceSegmentCreate) -> AudienceSegment:
    """Create a segment on ``campaign`` and record its creation event.

    Does not commit — used both by the standalone POST endpoint and by
    campaign creation with nested initial segments, so both paths share one
    transaction boundary owned by the caller.
    """
    assert_campaign_mutable(campaign)
    _check_unique_name(db, campaign.id, payload.name)

    segment = AudienceSegment(
        name=payload.name,
        perspective=payload.perspective,
        priorities=payload.priorities,
        concerns=payload.concerns,
        information_needs=payload.information_needs,
        is_synthetic=True,
    )
    campaign.segments.append(segment)
    db.flush()

    record_event(
        db,
        campaign_id=campaign.id,
        event_type=ActivityEventType.SEGMENT_CREATED,
        entity_type=EntityType.AUDIENCE_SEGMENT,
        entity_id=segment.id,
        title="Audience segment added",
        description=f"Added synthetic audience segment '{segment.name}' to '{campaign.title}'.",
    )
    return segment


def create_segment(
    db: Session, campaign: Campaign, payload: AudienceSegmentCreate
) -> AudienceSegment:
    """Standalone POST entry point: adds one segment and commits."""
    segment = add_segment(db, campaign, payload)
    commit_or_conflict(
        db, f"An audience segment named '{payload.name}' already exists for this campaign."
    )
    db.refresh(segment)
    return segment


def update_segment(
    db: Session,
    campaign: Campaign,
    segment: AudienceSegment,
    payload: AudienceSegmentUpdate,
) -> AudienceSegment:
    """Apply a partial update, recording an event only if something changed."""
    assert_campaign_mutable(campaign)
    provided = payload.model_dump(exclude_unset=True)

    new_name = provided.get("name")
    if new_name is not None and new_name.lower() != segment.name.lower():
        _check_unique_name(db, campaign.id, new_name, exclude_segment_id=segment.id)

    changed = False
    for field, value in provided.items():
        if getattr(segment, field) != value:
            setattr(segment, field, value)
            changed = True

    if changed:
        record_event(
            db,
            campaign_id=campaign.id,
            event_type=ActivityEventType.SEGMENT_UPDATED,
            entity_type=EntityType.AUDIENCE_SEGMENT,
            entity_id=segment.id,
            title="Audience segment updated",
            description=(
                f"Updated synthetic audience segment '{segment.name}' on '{campaign.title}'."
            ),
        )

    commit_or_conflict(
        db,
        f"An audience segment named '{segment.name}' already exists for this campaign.",
    )
    db.refresh(segment)
    return segment


def remove_segment(db: Session, campaign: Campaign, segment: AudienceSegment) -> None:
    """Delete a segment and record its removal event in the same transaction."""
    assert_campaign_mutable(campaign)
    name = segment.name
    segment_id = segment.id

    db.delete(segment)
    db.flush()

    record_event(
        db,
        campaign_id=campaign.id,
        event_type=ActivityEventType.SEGMENT_DELETED,
        entity_type=EntityType.AUDIENCE_SEGMENT,
        entity_id=segment_id,
        title="Audience segment removed",
        description=f"Removed synthetic audience segment '{name}' from '{campaign.title}'.",
    )
    db.commit()
