"""Schemas for immutable activity events.

There is deliberately no write schema here — clients cannot create, edit, or
delete an activity event through the API. Every row is inserted only by
``app.services.activity.record_event`` after a successful, validated mutation.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.models.enums import ActivityEventType, EntityType


class ActivityEventResponse(BaseModel):
    """One activity event as returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    campaign_id: UUID | None
    event_type: ActivityEventType
    entity_type: EntityType
    entity_id: UUID
    title: str
    description: str
    created_at: datetime


class ActivityListResponse(BaseModel):
    """Paginated, reverse-chronological activity feed."""

    items: list[ActivityEventResponse]
    total: int
    limit: int
    offset: int
