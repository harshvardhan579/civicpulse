"""Schemas for synthetic audience segments.

An audience segment represents a synthetic perspective, role, or concern
invented for demonstration — never a real or identifiable person. These
schemas deliberately have no field for demographics, party affiliation, or
any other sensitive-trait attribute.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.schemas.common import dedupe_preserving_order

SegmentName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=120)]
Perspective = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)
]
SegmentListItem = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)
]

_LIST_FIELDS = ("priorities", "concerns", "information_needs")
_MAX_LIST_ITEMS = 8


class AudienceSegmentCreate(BaseModel):
    """Payload to add a synthetic audience segment to a campaign."""

    model_config = ConfigDict(extra="forbid")

    name: SegmentName = Field(examples=["Daily Transit Riders"])
    perspective: Perspective = Field(
        examples=[
            "Synthetic perspective: residents who rely on public transit for "
            "most weekday trips and are sensitive to route reliability."
        ]
    )
    priorities: list[SegmentListItem] = Field(default_factory=list, max_length=_MAX_LIST_ITEMS)
    concerns: list[SegmentListItem] = Field(default_factory=list, max_length=_MAX_LIST_ITEMS)
    information_needs: list[SegmentListItem] = Field(
        default_factory=list, max_length=_MAX_LIST_ITEMS
    )

    @field_validator(*_LIST_FIELDS)
    @classmethod
    def _dedupe_list(cls, value: list[str]) -> list[str]:
        return dedupe_preserving_order(value)


class AudienceSegmentUpdate(BaseModel):
    """Partial-update payload for a synthetic audience segment.

    At least one field must be provided; ``campaign_id``, ``id``, timestamps,
    and ``is_synthetic`` are never settable — they simply have no field here.
    """

    model_config = ConfigDict(extra="forbid")

    name: SegmentName | None = None
    perspective: Perspective | None = None
    priorities: list[SegmentListItem] | None = Field(default=None, max_length=_MAX_LIST_ITEMS)
    concerns: list[SegmentListItem] | None = Field(default=None, max_length=_MAX_LIST_ITEMS)
    information_needs: list[SegmentListItem] | None = Field(
        default=None, max_length=_MAX_LIST_ITEMS
    )

    @field_validator(*_LIST_FIELDS)
    @classmethod
    def _dedupe_list(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else dedupe_preserving_order(value)

    @model_validator(mode="after")
    def _require_at_least_one_field(self) -> AudienceSegmentUpdate:
        # Class-level access: Pydantic 2.11+ deprecates reading `model_fields`
        # from an instance.
        if all(getattr(self, name) is None for name in type(self).model_fields):
            raise ValueError("Provide at least one field to update.")
        return self


class AudienceSegmentResponse(BaseModel):
    """A synthetic audience segment as returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    campaign_id: UUID
    name: str
    perspective: str
    priorities: list[str]
    concerns: list[str]
    information_needs: list[str]
    is_synthetic: bool
    created_at: datetime
    updated_at: datetime
