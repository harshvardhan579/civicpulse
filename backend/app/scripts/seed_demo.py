"""Idempotent synthetic demo-data seed.

Usage::

    python -m app.scripts.seed_demo

Creates two polished, explicitly fictional campaign briefs with a handful of
synthetic audience segments each. Every campaign and segment gets a
deterministic UUID (derived from a fixed namespace and a stable slug), so
re-running this script never creates a duplicate: it detects the
already-seeded row by id and skips it untouched — even if a developer has
since edited that row's content — rather than overwriting it.
"""

from __future__ import annotations

import logging
import sys
import uuid
from dataclasses import dataclass, field

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.session import get_sessionmaker
from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.models.enums import ActivityEventType, CampaignStatus, EntityType
from app.schemas.audience_segment import AudienceSegmentCreate
from app.schemas.campaign import CampaignCreate
from app.services.activity import record_event

logger = logging.getLogger(__name__)

# Fixed, arbitrary namespace UUID for this project's seed data. Combined with
# a stable slug via uuid5, this makes every seeded id reproducible across runs
# and across machines without persisting a separate "seed manifest" anywhere.
_SEED_NAMESPACE = uuid.UUID("c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1")


def _seed_id(slug: str) -> uuid.UUID:
    return uuid.uuid5(_SEED_NAMESPACE, slug)


@dataclass(frozen=True)
class SeedSegment:
    slug: str
    data: dict


@dataclass(frozen=True)
class SeedCampaign:
    slug: str
    data: dict
    segments: list[SeedSegment] = field(default_factory=list)


DEMO_CAMPAIGNS: list[SeedCampaign] = [
    SeedCampaign(
        slug="safe-routes-cedar-hollow",
        data={
            "title": "Fictional Safe Routes to School Initiative — Cedar Hollow",
            "issue_area": "Public infrastructure & pedestrian safety",
            "jurisdiction": "Cedar Hollow (fictional municipality)",
            "objective": (
                "Reduce pedestrian risk on the three highest-incident school "
                "routes in fictional Cedar Hollow within one budget cycle."
            ),
            "background": (
                "Synthetic demo scenario: invented incident data for fictional "
                "Cedar Hollow shows three school-adjacent crossings lack marked "
                "crosswalks or signal timing suited to foot traffic. No real "
                "municipality, agency, or incident is represented."
            ),
            "proposed_action": (
                "Propose a phased crosswalk and signal-timing upgrade at the "
                "three highest-incident routes, coordinated with the fictional "
                "Cedar Hollow public works department and funded from an "
                "invented demo budget line."
            ),
            "key_facts": [
                "Synthetic demo data: three school-adjacent crossings identified "
                "in this fictional scenario.",
                "Invented incident count used only to illustrate prioritization "
                "for this prototype.",
            ],
            "guardrails": [
                "No real incident, agency, or individual is represented.",
                "Nonpartisan framing only; no candidate or party messaging.",
            ],
            "status": CampaignStatus.READY,
        },
        segments=[
            SeedSegment(
                slug="daily-transit-riders",
                data={
                    "name": "Daily Transit Riders",
                    "perspective": (
                        "Synthetic perspective: residents who rely on public "
                        "transit for most weekday trips and are sensitive to "
                        "how safely they can walk to and from transit stops."
                    ),
                    "priorities": ["Safe, direct walking paths to transit stops"],
                    "concerns": ["Unmarked crossings near stops during peak hours"],
                    "information_needs": ["Timeline for crosswalk upgrades near stops"],
                },
            ),
            SeedSegment(
                slug="school-route-safety-partners",
                data={
                    "name": "School-Route Safety Partners",
                    "perspective": (
                        "Synthetic perspective: community members who help "
                        "coordinate safe walking routes for students during "
                        "school arrival and dismissal."
                    ),
                    "priorities": ["Reliable crossing supervision at peak times"],
                    "concerns": ["Inconsistent signal timing at school-adjacent crossings"],
                    "information_needs": ["Which crossings are scheduled for upgrades first"],
                },
            ),
            SeedSegment(
                slug="caregivers-seeking-program-information",
                data={
                    "name": "Caregivers Seeking Program Information",
                    "perspective": (
                        "Synthetic perspective: caregivers who want clear, "
                        "simple information about safety improvements that "
                        "affect their family's daily commute."
                    ),
                    "priorities": ["Plain-language updates on project timing"],
                    "concerns": ["Uncertainty about which routes are affected first"],
                    "information_needs": ["A simple map of planned crossing upgrades"],
                },
            ),
        ],
    ),
    SeedCampaign(
        slug="cooling-access-port-alder",
        data={
            "title": "Fictional Community Cooling Access Initiative — Port Alder",
            "issue_area": "Public health & heat resilience",
            "jurisdiction": "Port Alder (fictional municipality)",
            "objective": (
                "Expand awareness of and access to cooling resources for "
                "fictional Port Alder residents during high-heat periods."
            ),
            "background": (
                "Synthetic demo scenario: invented seasonal data for fictional "
                "Port Alder suggests uneven awareness of existing cooling "
                "resources across neighborhoods. No real municipality, agency, "
                "or resident is represented."
            ),
            "proposed_action": (
                "Propose a coordinated information campaign, developed with the "
                "fictional Port Alder community services office, highlighting "
                "existing cooling-access resources ahead of the next invented "
                "heat season."
            ),
            "key_facts": [
                "Synthetic demo data: awareness gap identified in this fictional scenario only.",
            ],
            "guardrails": [
                "No real resident, agency, or health record is represented.",
                "Nonpartisan framing only; no candidate or party messaging.",
            ],
            "status": CampaignStatus.DRAFT,
        },
        segments=[
            SeedSegment(
                slug="community-service-coordinators",
                data={
                    "name": "Community Service Coordinators",
                    "perspective": (
                        "Synthetic perspective: coordinators who connect "
                        "residents with existing public health and cooling "
                        "resources across fictional Port Alder."
                    ),
                    "priorities": ["A single up-to-date list of cooling resources"],
                    "concerns": ["Residents unaware resources already exist"],
                    "information_needs": ["Which neighborhoods have lowest awareness"],
                },
            ),
            SeedSegment(
                slug="caregivers-seeking-program-information",
                data={
                    "name": "Caregivers Seeking Program Information",
                    "perspective": (
                        "Synthetic perspective: caregivers who want to know "
                        "quickly where cooling resources are available during "
                        "high-heat periods."
                    ),
                    "priorities": ["Clear, simple guidance on nearest cooling options"],
                    "concerns": ["Information is scattered across multiple sources"],
                    "information_needs": ["One plain-language guide to cooling resources"],
                },
            ),
        ],
    ),
]


@dataclass
class SeedResult:
    inserted_campaigns: int = 0
    skipped_campaigns: int = 0
    inserted_segments: int = 0

    def summary(self, db: Session) -> str:
        total_campaigns = db.scalar(select(func.count()).select_from(Campaign)) or 0
        total_segments = db.scalar(select(func.count()).select_from(AudienceSegment)) or 0
        return (
            f"campaigns inserted={self.inserted_campaigns} "
            f"skipped={self.skipped_campaigns} | "
            f"segments inserted={self.inserted_segments} | "
            f"totals: campaigns={total_campaigns}, audience_segments={total_segments}"
        )


def run_seed(db: Session) -> SeedResult:
    """Insert the demo campaigns if absent; never touch an existing row.

    Every field is validated through the same schemas the API itself uses
    (``CampaignCreate`` / ``AudienceSegmentCreate``) before an ORM object is
    constructed, so seed data can never violate a constraint the API enforces.
    The transaction commits once, only after every seed record has validated
    and been inserted — a failure partway through rolls everything back.
    """
    result = SeedResult()

    for seed_campaign in DEMO_CAMPAIGNS:
        campaign_id = _seed_id(f"campaign:{seed_campaign.slug}")
        if db.get(Campaign, campaign_id) is not None:
            result.skipped_campaigns += 1
            continue

        validated = CampaignCreate.model_validate(seed_campaign.data)
        campaign = Campaign(
            id=campaign_id,
            title=validated.title,
            issue_area=validated.issue_area,
            jurisdiction=validated.jurisdiction,
            objective=validated.objective,
            background=validated.background,
            proposed_action=validated.proposed_action,
            key_facts=validated.key_facts,
            guardrails=validated.guardrails,
            status=validated.status,
            is_synthetic=True,
        )
        db.add(campaign)
        db.flush()

        record_event(
            db,
            campaign_id=campaign.id,
            event_type=ActivityEventType.CAMPAIGN_CREATED,
            entity_type=EntityType.CAMPAIGN,
            entity_id=campaign.id,
            title="Campaign created",
            description=f"Created fictional campaign '{campaign.title}'.",
        )

        for seed_segment in seed_campaign.segments:
            segment_id = _seed_id(f"segment:{seed_campaign.slug}:{seed_segment.slug}")
            validated_segment = AudienceSegmentCreate.model_validate(seed_segment.data)
            segment = AudienceSegment(
                id=segment_id,
                campaign_id=campaign.id,
                name=validated_segment.name,
                perspective=validated_segment.perspective,
                priorities=validated_segment.priorities,
                concerns=validated_segment.concerns,
                information_needs=validated_segment.information_needs,
                is_synthetic=True,
            )
            db.add(segment)
            db.flush()

            record_event(
                db,
                campaign_id=campaign.id,
                event_type=ActivityEventType.SEGMENT_CREATED,
                entity_type=EntityType.AUDIENCE_SEGMENT,
                entity_id=segment.id,
                title="Audience segment added",
                description=(
                    f"Added synthetic audience segment '{segment.name}' to '{campaign.title}'."
                ),
            )
            result.inserted_segments += 1

        result.inserted_campaigns += 1

    db.commit()
    return result


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)-8s %(message)s")
    session = get_sessionmaker()()
    try:
        result = run_seed(session)
    except Exception:
        session.rollback()
        logger.exception("Seed failed; transaction rolled back.")
        return 1
    else:
        print(f"Seed complete: {result.summary(session)}")
        return 0
    finally:
        session.close()


if __name__ == "__main__":
    sys.exit(main())
