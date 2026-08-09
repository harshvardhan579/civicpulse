"""Activity feed endpoint."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Query

from app.db.session import SessionDep
from app.models.enums import ActivityEventType
from app.schemas.activity import ActivityEventResponse, ActivityListResponse
from app.services.activity import list_activity as list_activity_service

router = APIRouter(prefix="/activity", tags=["activity"])


@router.get(
    "",
    response_model=ActivityListResponse,
    summary="List activity events, newest first",
)
def list_activity(
    db: SessionDep,
    campaign_id: Annotated[uuid.UUID | None, Query(description="Filter to one campaign.")] = None,
    event_type: Annotated[
        ActivityEventType | None, Query(description="Filter by event type.")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ActivityListResponse:
    events, total = list_activity_service(
        db, campaign_id=campaign_id, event_type=event_type, limit=limit, offset=offset
    )
    items = [ActivityEventResponse.model_validate(event) for event in events]
    return ActivityListResponse(items=items, total=total, limit=limit, offset=offset)
