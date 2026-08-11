"""Schemas for fictional/nonpartisan campaign briefs."""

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

from app.models.enums import CampaignProtection, CampaignStatus
from app.schemas.audience_segment import AudienceSegmentCreate, AudienceSegmentResponse
from app.schemas.common import dedupe_preserving_order

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=140)]
IssueArea = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100)]
Jurisdiction = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=140)
]
Objective = Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=800)]
Background = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=20, max_length=3000)
]
ProposedAction = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=20, max_length=3000)
]
ListItem = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]

_LIST_FIELDS = ("key_facts", "guardrails")
_MAX_LIST_ITEMS = 10

_TITLE_EXAMPLE = "Fictional Safe Routes to School Initiative — Cedar Hollow"
_JURISDICTION_EXAMPLE = "Cedar Hollow (fictional municipality)"
_OBJECTIVE_EXAMPLE = (
    "Reduce pedestrian risk on the three highest-incident school routes within "
    "one fictional budget cycle."
)
_BACKGROUND_EXAMPLE = (
    "Synthetic scenario: three school-adjacent crossings in fictional Cedar "
    "Hollow lack marked crosswalks or signal timing suited to foot traffic, "
    "based on invented incident data used for this demo."
)
_PROPOSED_ACTION_EXAMPLE = (
    "Propose a phased crosswalk and signal-timing upgrade at the three "
    "highest-incident routes, coordinated with the fictional Cedar Hollow "
    "public works department."
)


class CampaignCreate(BaseModel):
    """Payload to create a fictional campaign brief, with optional initial segments."""

    model_config = ConfigDict(extra="forbid")

    title: Title = Field(examples=[_TITLE_EXAMPLE])
    issue_area: IssueArea = Field(examples=["Public infrastructure & pedestrian safety"])
    jurisdiction: Jurisdiction = Field(examples=[_JURISDICTION_EXAMPLE])
    objective: Objective = Field(examples=[_OBJECTIVE_EXAMPLE])
    background: Background = Field(examples=[_BACKGROUND_EXAMPLE])
    proposed_action: ProposedAction = Field(examples=[_PROPOSED_ACTION_EXAMPLE])
    key_facts: list[ListItem] = Field(default_factory=list, max_length=_MAX_LIST_ITEMS)
    guardrails: list[ListItem] = Field(default_factory=list, max_length=_MAX_LIST_ITEMS)
    status: CampaignStatus = CampaignStatus.DRAFT
    segments: list[AudienceSegmentCreate] | None = Field(
        default=None,
        description="Optional initial synthetic audience segments, created "
        "atomically with the campaign.",
    )

    @field_validator(*_LIST_FIELDS)
    @classmethod
    def _dedupe_list(cls, value: list[str]) -> list[str]:
        return dedupe_preserving_order(value)


class CampaignUpdate(BaseModel):
    """Partial-update payload for a campaign.

    At least one field must be provided; ``id``, timestamps, and
    ``is_synthetic`` are never settable — they simply have no field here.
    """

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    issue_area: IssueArea | None = None
    jurisdiction: Jurisdiction | None = None
    objective: Objective | None = None
    background: Background | None = None
    proposed_action: ProposedAction | None = None
    key_facts: list[ListItem] | None = Field(default=None, max_length=_MAX_LIST_ITEMS)
    guardrails: list[ListItem] | None = Field(default=None, max_length=_MAX_LIST_ITEMS)
    status: CampaignStatus | None = None

    @field_validator(*_LIST_FIELDS)
    @classmethod
    def _dedupe_list(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else dedupe_preserving_order(value)

    @model_validator(mode="after")
    def _require_at_least_one_field(self) -> CampaignUpdate:
        # Class-level access: Pydantic 2.11+ deprecates reading `model_fields`
        # from an instance.
        if all(getattr(self, name) is None for name in type(self).model_fields):
            raise ValueError("Provide at least one field to update.")
        return self


class CampaignSummary(BaseModel):
    """Compact campaign representation used in lists, overview, and activity links."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    issue_area: str
    jurisdiction: str
    status: CampaignStatus
    is_synthetic: bool
    protection: CampaignProtection = Field(
        default=CampaignProtection.NONE,
        description=(
            "Read-only status of this campaign and everything beneath it. "
            "'showcase' records reject every mutation with a 403; the UI uses "
            "this to explain that rather than letting a control fail on click."
        ),
    )
    segment_count: int
    created_at: datetime
    updated_at: datetime


class CampaignDetail(CampaignSummary):
    """Full campaign representation, including brief content and segments."""

    objective: str
    background: str
    proposed_action: str
    key_facts: list[str]
    guardrails: list[str]
    segments: list[AudienceSegmentResponse]


class CampaignListResponse(BaseModel):
    """Paginated campaign list."""

    items: list[CampaignSummary]
    total: int
    limit: int
    offset: int
