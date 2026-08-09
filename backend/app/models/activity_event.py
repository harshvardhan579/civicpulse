"""The ActivityEvent domain model.

ActivityEvent rows are immutable, application-generated records of successful
mutations. No API route ever exposes a way to create, edit, or delete one
directly — see ``app.services.activity.record_event``, the sole insertion
point.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, func
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, uuid_pk
from app.models.enums import ActivityEventType, EntityType


class ActivityEvent(Base):
    """An immutable record of one successful, meaningful mutation.

    ``campaign_id`` is nullable with ``ON DELETE SET NULL``: when a campaign
    is deleted, its historical events lose the FK link (it would otherwise be
    impossible to keep them) but stay understandable because ``description``
    always embeds the campaign's title as plain text at write time.
    """

    __tablename__ = "activity_events"

    id: Mapped[uuid.UUID] = uuid_pk()
    campaign_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("campaigns.id", ondelete="SET NULL"),
        nullable=True,
    )

    event_type: Mapped[ActivityEventType] = mapped_column(
        SAEnum(
            ActivityEventType,
            name="activity_event_type",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    entity_type: Mapped[EntityType] = mapped_column(
        SAEnum(
            EntityType,
            name="activity_entity_type",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    entity_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False)

    # clock_timestamp(), not now(): several events written in one transaction
    # (a campaign create with initial segments, a seed run) must not collapse
    # to an identical timestamp — see TimestampMixin for the full rationale.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    )

    __table_args__ = (
        Index("ix_activity_events_created_at", "created_at"),
        Index("ix_activity_events_campaign_id", "campaign_id"),
    )

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return f"ActivityEvent(id={self.id!r}, event_type={self.event_type!r})"
