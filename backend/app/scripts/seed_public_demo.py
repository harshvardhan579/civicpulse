"""Deterministic, idempotent showcase seed for the public demo deployment.

Usage::

    python -m app.scripts.seed_public_demo

Creates **one** protected showcase campaign with synthetic audience segments,
one completed Message Studio run, and one analysed Survey Intelligence dataset
carrying a human correction — enough for a visitor to see every feature working
without changing anything.

Three rules make this safe to run against a production database:

1. **Everything goes through the real services.** The message run is produced
   by the actual workflow with the deterministic fake provider; the survey
   dataset is imported through the real CSV parser and classified by the real
   fake analyzer. Nothing here writes a label, a critique, or a provenance
   value by hand, so the showcase cannot claim work that did not happen.
2. **Provenance is whatever actually ran.** The run records `fake`, the
   dataset records `fake`. No OpenAI, BERT, RoBERTa, or transformer provenance
   is fabricated anywhere.
3. **Protection is applied last.** The graph is built while the campaign is
   still mutable, then marked `showcase` — which is also why a re-run can
   repair a missing child: it unprotects, repairs, and re-protects inside one
   transaction.

Idempotency is by **title**, not by a chosen primary key. An earlier draft
generated a `uuid5` and reassigned `Campaign.id` after creation; that updates a
primary key other rows already reference, and PostgreSQL rejected it on the
activity event the creation had just written. The showcase owns its title, so
looking it up is both simpler and safe.
"""

from __future__ import annotations

import logging
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import (
    LLMProvider,
    Settings,
    SurveyAnalyzerProvider,
    get_settings,
)
from app.db.session import get_sessionmaker
from app.models.campaign import Campaign
from app.models.enums import CampaignProtection, CampaignStatus, MessageRunStatus
from app.models.message_run import MessageRun
from app.models.survey_dataset import SurveyDataset
from app.schemas.audience_segment import AudienceSegmentCreate
from app.schemas.campaign import CampaignCreate
from app.schemas.message_run import MessageRunCreate
from app.services import audience_segments as segment_service
from app.services import campaigns as campaign_service
from app.services import message_runs as run_service
from app.services import survey_datasets as dataset_service
from app.services import survey_review as review_service
from app.survey.factory import get_analyzer

logger = logging.getLogger(__name__)

SHOWCASE_TITLE = "Fictional Riverside Crossing Safety Initiative"
DATASET_NAME = "Fictional Riverside pulse check"

#: Synthetic feedback. Every row carries a cue word the deterministic analyzer
#: recognises, so the showcase distribution is stable and explainable rather
#: than a digest nobody can check. Invented entirely — no real person,
#: organisation, contact detail, address, or political record appears.
_SURVEY_CSV = b"""response,segment
"The new crossing guards have made the school walk much safer for our children.",Parents
"The painted crossing is a welcome improvement to our street.",Neighbours
"Thanks for the clear signage near the library entrance.",Local businesses
"Unclear when the second phase of the work is due to begin.",Parents
"I have a question about how the crossing times were chosen.",Commuters
"Maybe the bus stop could move slightly closer to the crossing.",Commuters
"The detours have been frustrating and poorly explained.",Commuters
"Communication about the closure has been poor and our questions were ignored.",Local businesses
"The temporary crossing feels unsafe at pick-up time.",Parents
"""


class SeedRefused(RuntimeError):
    """The environment is not safe to seed. Raised before anything is written."""


def find_showcase(db: Session) -> Campaign | None:
    """The showcase campaign, if it exists. Identity is its title."""
    return db.scalar(select(Campaign).where(Campaign.title == SHOWCASE_TITLE))


def assert_safe_to_seed(settings: Settings) -> None:
    """Refuse unless this is an explicitly public-demo, fake-provider environment.

    Both conditions matter. Public-demo mode is what makes a *protected*
    showcase meaningful, and the fake providers are what make the seed free and
    reproducible — seeding with a live provider would spend money and produce
    output that differs on every database.
    """
    if not settings.public_demo_mode:
        raise SeedRefused(
            "Refusing to seed: PUBLIC_DEMO_MODE is not enabled. This command "
            "writes a protected showcase and is meant for a public deployment."
        )
    if settings.llm_provider is not LLMProvider.FAKE:
        raise SeedRefused(
            f"Refusing to seed: LLM_PROVIDER must be 'fake' (it is "
            f"'{settings.llm_provider.value}')."
        )
    if settings.survey_analyzer_provider is not SurveyAnalyzerProvider.FAKE:
        raise SeedRefused(
            f"Refusing to seed: SURVEY_ANALYZER_PROVIDER must be 'fake' (it is "
            f"'{settings.survey_analyzer_provider.value}')."
        )


def _campaign_payload() -> CampaignCreate:
    return CampaignCreate(
        title=SHOWCASE_TITLE,
        issue_area="Public infrastructure & pedestrian safety",
        jurisdiction="Riverside (fictional municipality)",
        objective=(
            "Explain the phased crossing upgrade near the fictional Riverside school "
            "and invite feedback before the second phase begins."
        ),
        background=(
            "A wholly fictional scenario written for this portfolio project. Three "
            "crossings on one invented corridor are being upgraded in two phases, "
            "and residents have asked for clearer information about timing and "
            "temporary detours. No real municipality, incident, or resident is "
            "described here."
        ),
        proposed_action=(
            "Publish a plain-language explanation of the second phase, its expected "
            "timing, and how to give feedback through the fictional public works office."
        ),
        key_facts=[
            "Three crossings on one fictional corridor are in scope",
            "The work is planned in two phases",
        ],
        guardrails=[
            "No partisan framing",
            "No statistic that is not in this brief",
            "Plain language, no jargon",
        ],
        status=CampaignStatus.READY,
        segments=[],
    )


_SEGMENTS = (
    AudienceSegmentCreate(
        name="Parents on the school route",
        perspective=(
            "Synthetic perspective: walks the corridor twice a day at peak times "
            "with young children."
        ),
        priorities=["Predictable crossing times", "Clear signage"],
        concerns=["Temporary crossings during construction"],
        information_needs=["When the second phase starts"],
    ),
    AudienceSegmentCreate(
        name="Weekday commuters",
        perspective="Synthetic perspective: drives and cycles the corridor on weekdays.",
        priorities=["Predictable journey times"],
        concerns=["Unannounced detours"],
        information_needs=["Which routes are affected and for how long"],
    ),
    AudienceSegmentCreate(
        name="Local business owners",
        perspective=(
            "Synthetic perspective: runs a fictional shop on the corridor and "
            "depends on foot traffic."
        ),
        priorities=["Continued access for customers"],
        concerns=["Reduced footfall during works"],
        information_needs=["How access is maintained during each phase"],
    ),
)


def _ensure_campaign(db: Session, settings: Settings) -> tuple[Campaign, bool]:
    """Return the showcase campaign, creating it through the real service."""
    existing = find_showcase(db)
    if existing is not None:
        return existing, False

    detail = campaign_service.create_campaign(db, _campaign_payload())
    return db.get(Campaign, detail.id), True


def _ensure_segments(db: Session, campaign: Campaign) -> int:
    """Add any missing segment. Repairs a partial seed without duplicating."""
    existing = {segment.name for segment in campaign.segments}
    added = 0
    for payload in _SEGMENTS:
        if payload.name in existing:
            continue
        segment_service.add_segment(db, campaign, payload)
        added += 1
    if added:
        db.flush()
    return added


def _ensure_message_run(db: Session, campaign: Campaign) -> bool:
    """Produce one completed run through the real workflow, if none exists."""
    existing = db.scalar(
        select(MessageRun)
        .where(MessageRun.campaign_id == campaign.id)
        .where(MessageRun.status == MessageRunStatus.SUCCEEDED)
        .limit(1)
    )
    if existing is not None:
        return False

    db.refresh(campaign)
    provider = run_service.require_configured_provider()
    payload = MessageRunCreate(
        segment_ids=[segment.id for segment in campaign.segments[:2]],
        channel="community_update",
        objective="explain_proposal",
        variants_per_segment=2,
        guidance="Explain the second phase plainly and invite feedback.",
    )
    # The real workflow, the real provider abstraction, the real persistence.
    run_service.create_run(db, campaign, payload, provider)
    return True


def _ensure_survey_dataset(db: Session, campaign: Campaign) -> bool:
    """Import and analyse one dataset through the real services, if absent."""
    existing = db.scalar(
        select(SurveyDataset).where(SurveyDataset.campaign_id == campaign.id).limit(1)
    )
    if existing is not None:
        return False

    dataset = dataset_service.import_dataset(
        db,
        campaign,
        name=DATASET_NAME,
        filename="riverside-pulse-check.csv",
        raw=_SURVEY_CSV,
    )
    analyzer = get_analyzer()
    dataset_service.analyze_dataset(db, dataset.id, analyzer)

    # One human correction, so the model-versus-effective comparison has
    # something to show. Applied through the review service, so it is a real
    # correction rather than a hand-written column value.
    refreshed = dataset_service.get_dataset_or_404(db, dataset.id)
    for response in sorted(refreshed.responses, key=lambda row: row.source_row):
        if response.model_sentiment is not None and response.human_sentiment is None:
            review_service.set_correction(
                db, refreshed, response, _opposite(response.model_sentiment)
            )
            break
    return True


def _opposite(label):
    """A different label from the model's, so the correction is visible."""
    from app.models.enums import SentimentLabel

    return (
        SentimentLabel.NEGATIVE
        if label is not SentimentLabel.NEGATIVE
        else (SentimentLabel.POSITIVE)
    )


def seed(db: Session, settings: Settings | None = None) -> dict[str, int | bool]:
    """Create or repair the showcase graph. Safe to run repeatedly."""
    settings = settings or get_settings()
    assert_safe_to_seed(settings)

    campaign, created = _ensure_campaign(db, settings)

    # Unprotect for the duration of the build. Every service mutation below
    # goes through the same guard a visitor's request would, so seeding a
    # protected campaign has to lower the flag rather than bypass the rule.
    campaign.protection = CampaignProtection.NONE
    db.flush()

    segments_added = _ensure_segments(db, campaign)
    run_added = _ensure_message_run(db, campaign)
    dataset_added = _ensure_survey_dataset(db, campaign)

    campaign.protection = CampaignProtection.SHOWCASE
    db.commit()

    return {
        "campaign_created": created,
        "segments_added": segments_added,
        "message_run_created": run_added,
        "survey_dataset_created": dataset_added,
    }


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    settings = get_settings()
    try:
        assert_safe_to_seed(settings)
    except SeedRefused as refusal:
        logger.error("%s", refusal)
        return 2

    with get_sessionmaker()() as session:
        result = seed(session, settings)

    # Counts and flags only — never a message body or a survey response.
    logger.info(
        "Showcase seed complete: campaign_created=%s segments_added=%s "
        "message_run_created=%s survey_dataset_created=%s",
        result["campaign_created"],
        result["segments_added"],
        result["message_run_created"],
        result["survey_dataset_created"],
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
