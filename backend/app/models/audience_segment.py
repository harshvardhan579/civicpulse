"""The AudienceSegment domain model.

An AudienceSegment is a synthetic perspective — a role, concern, or
information need invented for demonstration purposes. It never models an
identifiable real person and carries no demographic or sensitive-trait
fields by design.
"""

from __future__ import annotations

import uuid

from sqlalchemy import Boolean, ForeignKey, Index, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, uuid_pk


class AudienceSegment(Base, TimestampMixin):
    """A synthetic audience perspective belonging to exactly one campaign."""

    __tablename__ = "audience_segments"

    id: Mapped[uuid.UUID] = uuid_pk()
    campaign_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("campaigns.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    perspective: Mapped[str] = mapped_column(String(1000), nullable=False)

    priorities: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    concerns: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    information_needs: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )

    is_synthetic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    campaign: Mapped[Campaign] = relationship(back_populates="segments")  # noqa: F821

    __table_args__ = (
        Index("ix_audience_segments_campaign_id", "campaign_id"),
        # Segment names are unique within a campaign regardless of
        # capitalization ("Transit Riders" conflicts with "transit riders").
        Index(
            "ux_audience_segments_campaign_id_name_ci",
            "campaign_id",
            func.lower(name),
            unique=True,
        ),
    )

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return (
            f"AudienceSegment(id={self.id!r}, campaign_id={self.campaign_id!r}, name={self.name!r})"
        )
