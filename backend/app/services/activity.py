"""Activity event recording and retrieval.

``record_event`` is the *only* place an :class:`ActivityEvent` is ever
constructed. Routes never insert one directly, and there is no API route that
accepts a client-supplied activity event — that is what makes "clients cannot
create, edit, or delete activity events" true by construction rather than by
convention.
"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.activity_event import ActivityEvent
from app.models.enums import ActivityEventType, EntityType


def record_event(
    db: Session,
    *,
    campaign_id: uuid.UUID | None,
    event_type: ActivityEventType,
    entity_type: EntityType,
    entity_id: uuid.UUID,
    title: str,
    description: str,
) -> ActivityEvent:
    """Add an immutable activity event to the current transaction.

    Does not commit. The caller's transaction boundary decides when the event
    becomes durable, so every event lands in the same commit as the mutation
    it describes — a failed mutation never leaves an orphaned event behind.
    """
    event = ActivityEvent(
        campaign_id=campaign_id,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=entity_id,
        title=title,
        description=description,
    )
    db.add(event)
    db.flush()
    return event


def list_activity(
    db: Session,
    *,
    campaign_id: uuid.UUID | None = None,
    event_type: ActivityEventType | None = None,
    limit: int = 30,
    offset: int = 0,
) -> tuple[list[ActivityEvent], int]:
    """Return one page of activity events, newest first, with a total count."""
    query = select(ActivityEvent)
    if campaign_id is not None:
        query = query.where(ActivityEvent.campaign_id == campaign_id)
    if event_type is not None:
        query = query.where(ActivityEvent.event_type == event_type)

    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0

    query = (
        query.order_by(ActivityEvent.created_at.desc(), ActivityEvent.id.desc())
        .limit(limit)
        .offset(offset)
    )
    events = list(db.scalars(query).all())
    return events, total
