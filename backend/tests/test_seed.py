"""Tests for the idempotent synthetic demo-data seed."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.activity_event import ActivityEvent
from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.scripts.seed_demo import DEMO_CAMPAIGNS, run_seed


def test_first_run_inserts_expected_records(db_session: Session) -> None:
    result = run_seed(db_session)

    assert result.inserted_campaigns == len(DEMO_CAMPAIGNS)
    assert result.skipped_campaigns == 0
    expected_segments = sum(len(c.segments) for c in DEMO_CAMPAIGNS)
    assert result.inserted_segments == expected_segments

    campaign_count = db_session.query(Campaign).count()
    segment_count = db_session.query(AudienceSegment).count()
    assert campaign_count == len(DEMO_CAMPAIGNS)
    assert segment_count == expected_segments


def test_second_run_creates_no_duplicate_campaigns_or_segments(db_session: Session) -> None:
    run_seed(db_session)
    second = run_seed(db_session)

    assert second.inserted_campaigns == 0
    assert second.skipped_campaigns == len(DEMO_CAMPAIGNS)
    assert second.inserted_segments == 0

    campaign_count = db_session.query(Campaign).count()
    expected_segments = sum(len(c.segments) for c in DEMO_CAMPAIGNS)
    segment_count = db_session.query(AudienceSegment).count()
    assert campaign_count == len(DEMO_CAMPAIGNS)
    assert segment_count == expected_segments


def test_second_run_creates_no_duplicate_activity_events(db_session: Session) -> None:
    run_seed(db_session)
    events_after_first = db_session.scalars(select(ActivityEvent)).all()
    first_count = len(events_after_first)

    run_seed(db_session)
    events_after_second = db_session.scalars(select(ActivityEvent)).all()

    assert len(events_after_second) == first_count


def test_rerun_does_not_overwrite_a_user_modified_seeded_campaign(db_session: Session) -> None:
    run_seed(db_session)

    seeded = db_session.query(Campaign).first()
    seeded.title = "A Title The Developer Deliberately Changed"
    db_session.commit()

    run_seed(db_session)

    reloaded = db_session.get(Campaign, seeded.id)
    assert reloaded.title == "A Title The Developer Deliberately Changed"


def test_all_seeded_campaigns_and_segments_are_marked_synthetic(db_session: Session) -> None:
    run_seed(db_session)

    campaigns = db_session.query(Campaign).all()
    segments = db_session.query(AudienceSegment).all()

    assert campaigns and all(c.is_synthetic for c in campaigns)
    assert segments and all(s.is_synthetic for s in segments)
