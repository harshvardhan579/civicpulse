"""Campaign domain services: queries, mutations, and their transaction boundaries."""

from __future__ import annotations

import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.models.enums import ActivityEventType, CampaignStatus, EntityType
from app.schemas.audience_segment import AudienceSegmentResponse
from app.schemas.campaign import CampaignCreate, CampaignDetail, CampaignSummary, CampaignUpdate
from app.services.activity import record_event
from app.services.audience_segments import add_segment
from app.services.errors import commit_or_conflict
from app.services.protection import (
    assert_campaign_mutable,
    assert_visitor_quota_available,
    new_campaign_protection,
)


def _segment_count_subquery():
    """A correlated scalar subquery counting a campaign's segments.

    Selected alongside ``Campaign`` rows so list/overview queries get an
    accurate ``segment_count`` in one round trip instead of one query per
    campaign (N+1).
    """
    return (
        select(func.count(AudienceSegment.id))
        .where(AudienceSegment.campaign_id == Campaign.id)
        .correlate(Campaign)
        .scalar_subquery()
    )


def to_summary(campaign: Campaign, segment_count: int) -> CampaignSummary:
    return CampaignSummary(
        id=campaign.id,
        title=campaign.title,
        issue_area=campaign.issue_area,
        jurisdiction=campaign.jurisdiction,
        status=campaign.status,
        is_synthetic=campaign.is_synthetic,
        protection=campaign.protection,
        segment_count=segment_count,
        created_at=campaign.created_at,
        updated_at=campaign.updated_at,
    )


def to_detail(campaign: Campaign) -> CampaignDetail:
    """Build a CampaignDetail. Requires ``campaign.segments`` to be loaded."""
    segments = [AudienceSegmentResponse.model_validate(s) for s in campaign.segments]
    return CampaignDetail(
        **to_summary(campaign, len(segments)).model_dump(),
        objective=campaign.objective,
        background=campaign.background,
        proposed_action=campaign.proposed_action,
        key_facts=list(campaign.key_facts),
        guardrails=list(campaign.guardrails),
        segments=segments,
    )


def get_campaign_or_404(db: Session, campaign_id: uuid.UUID) -> Campaign:
    query = (
        select(Campaign).where(Campaign.id == campaign_id).options(selectinload(Campaign.segments))
    )
    campaign = db.scalars(query).first()
    if campaign is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Campaign not found.")
    return campaign


def list_campaigns(
    db: Session,
    *,
    q: str | None,
    status_filter: CampaignStatus | None,
    limit: int,
    offset: int,
) -> tuple[list[CampaignSummary], int]:
    """Search, filter, and paginate campaigns with a stable, deterministic order.

    Ordering is most-recently-updated first, with the UUID primary key as a
    deterministic tie-breaker for campaigns sharing the same ``updated_at``.
    """
    base_query = select(Campaign)
    if q:
        pattern = f"%{q.strip()}%"
        base_query = base_query.where(
            or_(
                Campaign.title.ilike(pattern),
                Campaign.issue_area.ilike(pattern),
                Campaign.jurisdiction.ilike(pattern),
            )
        )
    if status_filter is not None:
        base_query = base_query.where(Campaign.status == status_filter)

    total = db.scalar(select(func.count()).select_from(base_query.subquery())) or 0

    query = (
        base_query.add_columns(_segment_count_subquery().label("segment_count"))
        .order_by(Campaign.updated_at.desc(), Campaign.id.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = db.execute(query).all()
    items = [to_summary(campaign, segment_count) for campaign, segment_count in rows]
    return items, total


def create_campaign(db: Session, payload: CampaignCreate) -> CampaignDetail:
    """Create a campaign and its optional initial segments in one transaction.

    Any failure — an invalid nested segment, a duplicate segment name — raises
    before ``db.commit()`` is reached, so the whole operation rolls back with
    nothing partially persisted.
    """
    # Refuse before doing any work: a public demo that is already full should
    # not parse and validate a payload it will not keep.
    assert_visitor_quota_available(db)

    campaign = Campaign(
        protection=new_campaign_protection(),
        title=payload.title,
        issue_area=payload.issue_area,
        jurisdiction=payload.jurisdiction,
        objective=payload.objective,
        background=payload.background,
        proposed_action=payload.proposed_action,
        key_facts=payload.key_facts,
        guardrails=payload.guardrails,
        status=payload.status,
        is_synthetic=True,
    )
    db.add(campaign)
    db.flush()

    record_event(
        db,
        campaign_id=campaign.id,
        event_type=ActivityEventType.CAMPAIGN_CREATED,
        entity_type=EntityType.CAMPAIGN,
        entity_id=campaign.id,
        title="Campaign created",
        description=f"Created fictional campaign '{campaign.title}'.",
    )

    try:
        for segment_payload in payload.segments or []:
            add_segment(db, campaign, segment_payload)
    except Exception:
        # Explicit and self-contained rather than relying on the FastAPI
        # session dependency's own exception handling, so the "no partial
        # campaign on nested-segment failure" guarantee holds regardless of
        # how the surrounding session is wired (production or tests).
        db.rollback()
        raise

    commit_or_conflict(db, "Could not create campaign due to a duplicate segment name.")
    db.refresh(campaign, attribute_names=["segments"])
    return to_detail(campaign)


def update_campaign(db: Session, campaign_id: uuid.UUID, payload: CampaignUpdate) -> CampaignDetail:
    """Apply a partial update, emitting events only for fields that actually changed.

    Content-field changes and a status change are tracked independently, so a
    single PATCH that changes both emits both events, and a PATCH whose
    provided values match the current row emits none.
    """
    campaign = get_campaign_or_404(db, campaign_id)
    assert_campaign_mutable(campaign)

    provided = payload.model_dump(exclude_unset=True)
    new_status = provided.pop("status", None)

    status_changed = new_status is not None and new_status != campaign.status
    if status_changed:
        campaign.status = new_status

    content_changed = False
    for field, value in provided.items():
        if getattr(campaign, field) != value:
            setattr(campaign, field, value)
            content_changed = True

    if content_changed:
        record_event(
            db,
            campaign_id=campaign.id,
            event_type=ActivityEventType.CAMPAIGN_UPDATED,
            entity_type=EntityType.CAMPAIGN,
            entity_id=campaign.id,
            title="Campaign updated",
            description=f"Updated fictional campaign '{campaign.title}'.",
        )
    if status_changed:
        record_event(
            db,
            campaign_id=campaign.id,
            event_type=ActivityEventType.CAMPAIGN_STATUS_CHANGED,
            entity_type=EntityType.CAMPAIGN,
            entity_id=campaign.id,
            title="Campaign status changed",
            description=f"Changed status of '{campaign.title}' to {campaign.status.value}.",
        )

    db.commit()
    db.refresh(campaign, attribute_names=["segments"])
    return to_detail(campaign)


def delete_campaign(db: Session, campaign_id: uuid.UUID) -> None:
    """Delete a campaign (cascading its segments) and retain one deletion event.

    The deletion event is created with ``campaign_id=None`` from the start —
    the campaign row will no longer exist — and its description embeds the
    campaign's title as plain text, so it stays understandable even though it
    can no longer be linked to a campaign page.
    """
    campaign = get_campaign_or_404(db, campaign_id)
    assert_campaign_mutable(campaign)
    title = campaign.title
    campaign_ref_id = campaign.id

    db.delete(campaign)
    db.flush()

    record_event(
        db,
        campaign_id=None,
        event_type=ActivityEventType.CAMPAIGN_DELETED,
        entity_type=EntityType.CAMPAIGN,
        entity_id=campaign_ref_id,
        title="Campaign deleted",
        description=f"Deleted fictional campaign '{title}'.",
    )
    db.commit()
