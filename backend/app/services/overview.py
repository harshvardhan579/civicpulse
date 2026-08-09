"""Workspace overview: database-derived counts and recent items.

Every number here comes from a real query against the current database
state — there is no hardcoded or invented value, and no field for a feature
(messages, surveys, sentiment) that does not exist yet.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.models.enums import CampaignStatus
from app.schemas.activity import ActivityEventResponse
from app.schemas.overview import OverviewResponse
from app.services.activity import list_activity
from app.services.campaigns import list_campaigns

RECENT_CAMPAIGNS_LIMIT = 5
RECENT_ACTIVITY_LIMIT = 5


def get_overview(db: Session) -> OverviewResponse:
    status_counts = dict(
        db.execute(select(Campaign.status, func.count()).group_by(Campaign.status)).all()
    )
    total_segments = db.scalar(select(func.count()).select_from(AudienceSegment)) or 0

    recent_campaigns, _ = list_campaigns(
        db, q=None, status_filter=None, limit=RECENT_CAMPAIGNS_LIMIT, offset=0
    )
    recent_events, _ = list_activity(db, limit=RECENT_ACTIVITY_LIMIT, offset=0)

    return OverviewResponse(
        total_campaigns=sum(status_counts.values()),
        draft_campaigns=status_counts.get(CampaignStatus.DRAFT, 0),
        ready_campaigns=status_counts.get(CampaignStatus.READY, 0),
        archived_campaigns=status_counts.get(CampaignStatus.ARCHIVED, 0),
        total_audience_segments=total_segments,
        recent_campaigns=recent_campaigns,
        recent_activity=[ActivityEventResponse.model_validate(event) for event in recent_events],
    )
