"""The production showcase seed.

The properties that matter are honesty and idempotency: everything the seed
creates must have been produced by the real services with the deterministic
providers, and running it twice must not produce two of anything.
"""

from __future__ import annotations

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.campaign import Campaign
from app.models.enums import CampaignProtection, MessageRunStatus, SurveyDatasetStatus
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from app.scripts.seed_public_demo import (
    SHOWCASE_TITLE,
    SeedRefused,
    assert_safe_to_seed,
    find_showcase,
    seed,
)


def showcase_id(db: Session):
    campaign = find_showcase(db)
    return campaign.id if campaign else None


def demo_settings(**overrides) -> Settings:
    base = {
        "PUBLIC_DEMO_MODE": True,
        "LLM_PROVIDER": "fake",
        "SURVEY_ANALYZER_PROVIDER": "fake",
        "CORS_ORIGINS": "https://demo.example",
    }
    base.update(overrides)
    return Settings(**base)


@pytest.fixture
def demo_env(monkeypatch: pytest.MonkeyPatch):
    """Select the fake providers through the real settings, as production does."""
    from app.core.config import get_settings

    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    monkeypatch.setenv("SURVEY_ANALYZER_PROVIDER", "fake")
    monkeypatch.setenv("CORS_ORIGINS", "https://demo.example")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


class TestSeedRefusesUnsafeEnvironments:
    def test_it_requires_public_demo_mode(self) -> None:
        with pytest.raises(SeedRefused, match="PUBLIC_DEMO_MODE"):
            assert_safe_to_seed(demo_settings(PUBLIC_DEMO_MODE=False))

    @pytest.mark.parametrize("provider", ["openai", "disabled"])
    def test_it_requires_the_fake_message_provider(self, provider: str) -> None:
        with pytest.raises(SeedRefused, match="LLM_PROVIDER"):
            assert_safe_to_seed(demo_settings(LLM_PROVIDER=provider))

    @pytest.mark.parametrize("provider", ["huggingface", "disabled"])
    def test_it_requires_the_fake_analyzer(self, provider: str) -> None:
        with pytest.raises(SeedRefused, match="SURVEY_ANALYZER_PROVIDER"):
            assert_safe_to_seed(demo_settings(SURVEY_ANALYZER_PROVIDER=provider))

    def test_a_refusal_writes_nothing(self, db_session: Session, demo_env) -> None:
        before = db_session.scalar(select(func.count()).select_from(Campaign))
        with pytest.raises(SeedRefused):
            seed(db_session, demo_settings(LLM_PROVIDER="openai"))
        db_session.expire_all()
        assert db_session.scalar(select(func.count()).select_from(Campaign)) == before


class TestFirstSeed:
    def test_it_creates_the_full_showcase_graph(self, db_session: Session, demo_env) -> None:
        result = seed(db_session)

        assert result["campaign_created"] is True
        assert result["segments_added"] == 3
        assert result["message_run_created"] is True
        assert result["survey_dataset_created"] is True

        campaign = find_showcase(db_session)
        assert campaign is not None
        assert campaign.title == SHOWCASE_TITLE
        assert campaign.is_synthetic is True
        assert len(campaign.segments) == 3

    def test_the_graph_is_protected_when_it_finishes(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        campaign = find_showcase(db_session)
        assert campaign.protection is CampaignProtection.SHOWCASE

    def test_the_message_run_is_a_real_completed_run(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        campaign_id = showcase_id(db_session)

        run = db_session.scalar(select(MessageRun).where(MessageRun.campaign_id == campaign_id))
        assert run.status is MessageRunStatus.SUCCEEDED
        variants = db_session.scalars(
            select(MessageVariant).where(MessageVariant.run_id == run.id)
        ).all()
        assert len(variants) > 0
        assert all(variant.original_text for variant in variants)

    def test_the_run_records_the_provider_that_actually_ran(
        self, db_session: Session, demo_env
    ) -> None:
        """No fabricated provenance: the seed used the fake provider, so the
        row says fake — never openai, and never a model name that implies one."""
        seed(db_session)
        run = db_session.scalar(
            select(MessageRun).where(MessageRun.campaign_id == showcase_id(db_session))
        )
        assert run.provider == "fake"
        assert "gpt" not in (run.model or "").lower()

    def test_the_survey_dataset_is_really_analysed(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        dataset = db_session.scalar(
            select(SurveyDataset).where(SurveyDataset.campaign_id == showcase_id(db_session))
        )
        assert dataset.status is SurveyDatasetStatus.SUCCEEDED
        assert dataset.analyzer_provider == "fake"
        # Never claims a transformer it did not run.
        assert "roberta" not in (dataset.analyzer_model or "").lower()
        assert "bert" not in (dataset.analyzer_model or "").lower()

        rows = db_session.scalars(
            select(SurveyResponse).where(SurveyResponse.dataset_id == dataset.id)
        ).all()
        assert len(rows) == 9
        assert all(row.model_sentiment is not None for row in rows)

    def test_it_includes_one_human_correction(self, db_session: Session, demo_env) -> None:
        """So the model-versus-effective comparison has something to show."""
        seed(db_session)
        dataset = db_session.scalar(
            select(SurveyDataset).where(SurveyDataset.campaign_id == showcase_id(db_session))
        )
        corrected = db_session.scalars(
            select(SurveyResponse)
            .where(SurveyResponse.dataset_id == dataset.id)
            .where(SurveyResponse.human_sentiment.is_not(None))
        ).all()
        assert len(corrected) == 1
        assert corrected[0].model_sentiment is not None
        assert corrected[0].human_sentiment != corrected[0].model_sentiment


class TestIdempotency:
    def test_a_second_run_creates_nothing(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        result = seed(db_session)

        assert result == {
            "campaign_created": False,
            "segments_added": 0,
            "message_run_created": False,
            "survey_dataset_created": False,
        }

    def test_a_second_run_leaves_the_counts_unchanged(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        campaign_id = showcase_id(db_session)

        def counts():
            db_session.expire_all()
            return (
                db_session.scalar(
                    select(func.count()).select_from(Campaign).where(Campaign.id == campaign_id)
                ),
                db_session.scalar(
                    select(func.count())
                    .select_from(MessageRun)
                    .where(MessageRun.campaign_id == campaign_id)
                ),
                db_session.scalar(
                    select(func.count())
                    .select_from(SurveyDataset)
                    .where(SurveyDataset.campaign_id == campaign_id)
                ),
            )

        before = counts()
        seed(db_session)
        assert counts() == before == (1, 1, 1)

    def test_it_repairs_a_missing_segment(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        campaign = find_showcase(db_session)
        campaign.protection = CampaignProtection.NONE
        db_session.delete(campaign.segments[0])
        db_session.commit()

        result = seed(db_session)

        assert result["segments_added"] == 1
        db_session.expire_all()
        assert len(find_showcase(db_session).segments) == 3

    def test_it_repairs_a_missing_survey_dataset(self, db_session: Session, demo_env) -> None:
        seed(db_session)
        campaign_id = showcase_id(db_session)
        dataset = db_session.scalar(
            select(SurveyDataset).where(SurveyDataset.campaign_id == campaign_id)
        )
        db_session.delete(dataset)
        db_session.commit()

        result = seed(db_session)

        assert result["survey_dataset_created"] is True
        db_session.expire_all()
        assert (
            db_session.scalar(
                select(func.count())
                .select_from(SurveyDataset)
                .where(SurveyDataset.campaign_id == campaign_id)
            )
            == 1
        )

    def test_re_seeding_leaves_the_graph_protected(self, db_session: Session, demo_env) -> None:
        """A repair lowers protection to do its work; it must not leave it
        lowered."""
        seed(db_session)
        seed(db_session)
        db_session.expire_all()
        campaign = find_showcase(db_session)
        assert campaign.protection is CampaignProtection.SHOWCASE


class TestSeedTouchesNoHostedProvider:
    def test_no_openai_client_is_constructed(
        self, db_session: Session, demo_env, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def _explode(*args, **kwargs):  # pragma: no cover - must not be reached
            raise AssertionError("the seed must never construct a live provider")

        monkeypatch.setattr("app.ai.factory.build_openai_provider", _explode, raising=False)
        seed(db_session)

    def test_no_transformer_is_loaded(
        self, db_session: Session, demo_env, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def _explode(**kwargs):  # pragma: no cover - must not be reached
            raise AssertionError("the seed must never load a transformer")

        monkeypatch.setattr("app.survey.huggingface_analyzer._build_pipeline", _explode)
        seed(db_session)
