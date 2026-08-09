"""Campaign and audience-segment endpoints.

Segment routes live in this module (rather than a separate file) because
every one of them first resolves the parent campaign through the same
dependency — splitting them apart would only add an import for no clarity.
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.db.session import SessionDep
from app.models.enums import CampaignStatus
from app.schemas.audience_segment import (
    AudienceSegmentCreate,
    AudienceSegmentResponse,
    AudienceSegmentUpdate,
)
from app.schemas.campaign import (
    CampaignCreate,
    CampaignDetail,
    CampaignListResponse,
    CampaignUpdate,
)
from app.schemas.common import ErrorResponse
from app.services import audience_segments as segment_service
from app.services import campaigns as campaign_service

router = APIRouter(prefix="/campaigns", tags=["campaigns"])

CampaignId = Annotated[uuid.UUID, Path(description="Campaign identifier.")]
SegmentId = Annotated[uuid.UUID, Path(description="Audience segment identifier.")]


@router.post(
    "",
    response_model=CampaignDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Create a fictional campaign brief",
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse}},
)
def create_campaign(payload: CampaignCreate, db: SessionDep) -> CampaignDetail:
    """Create a campaign and, atomically, any initial synthetic segments."""
    return campaign_service.create_campaign(db, payload)


@router.get(
    "",
    response_model=CampaignListResponse,
    summary="Search and list campaigns",
)
def list_campaigns(
    db: SessionDep,
    q: Annotated[
        str | None, Query(description="Search title, issue area, or jurisdiction.")
    ] = None,
    status_filter: Annotated[
        CampaignStatus | None, Query(alias="status", description="Filter by lifecycle status.")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=100, description="Page size.")] = 20,
    offset: Annotated[int, Query(ge=0, description="Number of items to skip.")] = 0,
) -> CampaignListResponse:
    """Return a page of campaigns, most recently updated first."""
    items, total = campaign_service.list_campaigns(
        db, q=q, status_filter=status_filter, limit=limit, offset=offset
    )
    return CampaignListResponse(items=items, total=total, limit=limit, offset=offset)


@router.get(
    "/{campaign_id}",
    response_model=CampaignDetail,
    summary="Get a campaign and its audience segments",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def get_campaign(campaign_id: CampaignId, db: SessionDep) -> CampaignDetail:
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    return campaign_service.to_detail(campaign)


@router.patch(
    "/{campaign_id}",
    response_model=CampaignDetail,
    summary="Partially update a campaign",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "Empty update payload."},
    },
)
def update_campaign(
    campaign_id: CampaignId, payload: CampaignUpdate, db: SessionDep
) -> CampaignDetail:
    return campaign_service.update_campaign(db, campaign_id, payload)


@router.delete(
    "/{campaign_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a campaign and its audience segments",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def delete_campaign(campaign_id: CampaignId, db: SessionDep) -> None:
    campaign_service.delete_campaign(db, campaign_id)


@router.get(
    "/{campaign_id}/segments",
    response_model=list[AudienceSegmentResponse],
    summary="List a campaign's synthetic audience segments",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def list_segments(campaign_id: CampaignId, db: SessionDep) -> list[AudienceSegmentResponse]:
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    return segment_service.list_segments(db, campaign)


@router.post(
    "/{campaign_id}/segments",
    response_model=AudienceSegmentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a synthetic audience segment to a campaign",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
    },
)
def create_segment(
    campaign_id: CampaignId, payload: AudienceSegmentCreate, db: SessionDep
) -> AudienceSegmentResponse:
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    return segment_service.create_segment(db, campaign, payload)


@router.patch(
    "/{campaign_id}/segments/{segment_id}",
    response_model=AudienceSegmentResponse,
    summary="Partially update a synthetic audience segment",
    responses={
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
        status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "Empty update payload."},
    },
)
def update_segment(
    campaign_id: CampaignId,
    segment_id: SegmentId,
    payload: AudienceSegmentUpdate,
    db: SessionDep,
) -> AudienceSegmentResponse:
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    segment = segment_service.get_segment_or_404(db, campaign_id, segment_id)
    return segment_service.update_segment(db, campaign, segment, payload)


@router.delete(
    "/{campaign_id}/segments/{segment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a synthetic audience segment",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse}},
)
def delete_segment(campaign_id: CampaignId, segment_id: SegmentId, db: SessionDep) -> None:
    campaign = campaign_service.get_campaign_or_404(db, campaign_id)
    segment = segment_service.get_segment_or_404(db, campaign_id, segment_id)
    segment_service.remove_segment(db, campaign, segment)
