"""The Campaign domain model — one fictional, nonpartisan campaign brief."""

from __future__ import annotations

import uuid

from sqlalchemy import Boolean, Index, String, text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, uuid_pk
from app.models.enums import CampaignProtection, CampaignStatus


class Campaign(Base, TimestampMixin):
    """A fictional/nonpartisan campaign brief and its lifecycle state.

    ``is_synthetic`` is always ``True`` in this prototype and is never
    settable by a client — see ``app.schemas.campaign`` for the write schemas
    that omit the field entirely.
    """

    __tablename__ = "campaigns"

    id: Mapped[uuid.UUID] = uuid_pk()

    title: Mapped[str] = mapped_column(String(140), nullable=False)
    issue_area: Mapped[str] = mapped_column(String(100), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(140), nullable=False)
    objective: Mapped[str] = mapped_column(String(800), nullable=False)
    background: Mapped[str] = mapped_column(String(3000), nullable=False)
    proposed_action: Mapped[str] = mapped_column(String(3000), nullable=False)

    key_facts: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    guardrails: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )

    status: Mapped[CampaignStatus] = mapped_column(
        SAEnum(
            CampaignStatus,
            name="campaign_status",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        default=CampaignStatus.DRAFT,
        server_default=CampaignStatus.DRAFT.value,
    )
    is_synthetic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    protection: Mapped[CampaignProtection] = mapped_column(
        SAEnum(
            CampaignProtection,
            name="campaign_protection",
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
        default=CampaignProtection.NONE,
        server_default=CampaignProtection.NONE.value,
        index=True,
        doc=(
            "Root-of-aggregate mutability. Every existing row is 'none' — an "
            "ordinary record that is neither protected nor disposable. See "
            "app.services.protection for the single place this is enforced."
        ),
    )

    segments: Mapped[list[AudienceSegment]] = relationship(  # noqa: F821
        back_populates="campaign",
        cascade="all, delete-orphan",
        order_by="AudienceSegment.created_at",
    )

    __table_args__ = (
        Index("ix_campaigns_status", "status"),
        Index("ix_campaigns_updated_at", "updated_at"),
    )

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        return f"Campaign(id={self.id!r}, title={self.title!r}, status={self.status!r})"
