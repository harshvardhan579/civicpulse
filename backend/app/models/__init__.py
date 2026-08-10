"""SQLAlchemy declarative models.

Importing this package registers every mapped class on ``Base.metadata``,
which is what Alembic's autogenerate and the test schema fixtures rely on.
"""

from __future__ import annotations

from app.models.activity_event import ActivityEvent
from app.models.audience_segment import AudienceSegment
from app.models.base import Base
from app.models.campaign import Campaign
from app.models.enums import (
    ActivityEventType,
    CampaignStatus,
    EntityType,
    MessageChannel,
    MessageObjective,
    MessageRunStatus,
    SentimentLabel,
    SurveyDatasetStatus,
    VariantReviewStatus,
    VariantWorkflowStatus,
)
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse

__all__ = [
    "ActivityEvent",
    "ActivityEventType",
    "AudienceSegment",
    "Base",
    "Campaign",
    "CampaignStatus",
    "EntityType",
    "MessageChannel",
    "MessageObjective",
    "MessageRun",
    "MessageRunStatus",
    "MessageVariant",
    "SentimentLabel",
    "SurveyDataset",
    "SurveyDatasetStatus",
    "SurveyResponse",
    "VariantReviewStatus",
    "VariantWorkflowStatus",
]
