"""Centrally defined enums shared by ORM models and Pydantic schemas.

Defining each enum once here — rather than once per layer — is what makes
"status must use one centrally defined enum" true in practice: the database
column, the API schema, and the query-parameter type all import from here.
"""

from __future__ import annotations

from enum import StrEnum


class CampaignStatus(StrEnum):
    """Lifecycle status of a fictional campaign brief."""

    DRAFT = "draft"
    READY = "ready"
    ARCHIVED = "archived"


class EntityType(StrEnum):
    """Kind of entity an :class:`~app.models.activity_event.ActivityEvent` describes."""

    CAMPAIGN = "campaign"
    AUDIENCE_SEGMENT = "audience_segment"


class ActivityEventType(StrEnum):
    """Application-defined activity event types.

    Every value corresponds to one successful, validated mutation. Nothing
    else may create an :class:`~app.models.activity_event.ActivityEvent`.
    """

    CAMPAIGN_CREATED = "campaign.created"
    CAMPAIGN_UPDATED = "campaign.updated"
    CAMPAIGN_STATUS_CHANGED = "campaign.status_changed"
    CAMPAIGN_DELETED = "campaign.deleted"
    SEGMENT_CREATED = "audience_segment.created"
    SEGMENT_UPDATED = "audience_segment.updated"
    SEGMENT_DELETED = "audience_segment.deleted"
