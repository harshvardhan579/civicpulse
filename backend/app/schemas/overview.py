"""Schema for the workspace overview.

Every value here is computed from the database at request time — see
``app.services.overview.get_overview``. There is intentionally no field for
messages, survey responses, sentiment, or any other feature that does not
exist yet in this prototype.
"""

from __future__ import annotations

from pydantic import BaseModel

from app.schemas.activity import ActivityEventResponse
from app.schemas.campaign import CampaignSummary


class OverviewResponse(BaseModel):
    """Database-derived counts and recent items for the Overview page."""

    total_campaigns: int
    draft_campaigns: int
    ready_campaigns: int
    archived_campaigns: int
    total_audience_segments: int
    recent_campaigns: list[CampaignSummary]
    recent_activity: list[ActivityEventResponse]
