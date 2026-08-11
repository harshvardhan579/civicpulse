"""The single place that decides whether a record may be changed.

Every mutation in the product — campaign, segment, message run, variant
review, survey import, analysis, correction, dataset deletion — passes through
:func:`assert_campaign_mutable`. Route handlers never re-implement the rule;
they call the service, and the service asks here. One function means one place
to read, one place to test, and no possibility of a new endpoint quietly
missing the check.

**Showcase protection is unconditional**, not gated on public-demo mode. A
record explicitly marked `showcase` is read-only wherever the application runs,
so the behaviour a developer sees locally is the behaviour a visitor gets.
Ordinary records (`none`) are unaffected everywhere, which is what keeps this
from touching the existing local data.

**Visitor quotas are conditional** — they apply only in public-demo mode,
because they exist to bound an unauthenticated internet deployment and would
be pure friction locally.
"""

from __future__ import annotations

import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models.campaign import Campaign
from app.models.enums import CampaignProtection

SHOWCASE_READONLY_MESSAGE = (
    "This is the read-only showcase campaign. Create your own campaign to try "
    "importing, generating, and reviewing."
)
VISITOR_QUOTA_MESSAGE = (
    "This public demo is holding as many visitor campaigns as it allows. "
    "Delete one you created, or try again later."
)


def assert_campaign_mutable(campaign: Campaign) -> None:
    """Refuse any change to a protected showcase campaign or its descendants.

    A `403` rather than a `404`: the record is genuinely there and genuinely
    readable, and pretending otherwise would make the demo confusing.
    """
    if campaign.protection is CampaignProtection.SHOWCASE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, SHOWCASE_READONLY_MESSAGE)


def assert_campaign_id_mutable(db: Session, campaign_id: uuid.UUID) -> None:
    """`assert_campaign_mutable` for callers that hold only an id.

    Used by the survey services, which reach a campaign through a dataset.
    """
    protection = db.scalar(select(Campaign.protection).where(Campaign.id == campaign_id))
    if protection is CampaignProtection.SHOWCASE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, SHOWCASE_READONLY_MESSAGE)


def new_campaign_protection(settings: Settings | None = None) -> CampaignProtection:
    """What a campaign created through the API should be marked as.

    In public-demo mode a visitor's campaign is marked `visitor` at creation —
    a positive marker, written at the moment we know it is visitor data, rather
    than inferred later from the absence of protection.
    """
    settings = settings or get_settings()
    return CampaignProtection.VISITOR if settings.public_demo_mode else CampaignProtection.NONE


def assert_visitor_quota_available(db: Session, settings: Settings | None = None) -> None:
    """Bound how much a public demo can accumulate.

    Counts only `visitor` rows. Showcase records do not consume the quota
    (there would be no way to free it), and ordinary `none` records are not
    visitor data at all.
    """
    settings = settings or get_settings()
    if not settings.public_demo_mode:
        return

    stored = (
        db.scalar(
            select(func.count())
            .select_from(Campaign)
            .where(Campaign.protection == CampaignProtection.VISITOR)
        )
        or 0
    )
    if stored >= settings.public_demo_max_visitor_campaigns:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, VISITOR_QUOTA_MESSAGE)
