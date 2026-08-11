"""Public-demo release hardening.

Four properties, each of which would be a real incident if it regressed:

1. A public deployment cannot start if it could reach a paid or hosted model.
2. The showcase graph is readable by everyone and mutable by nobody.
3. Ordinary local records are unaffected by any of this.
4. Cleanup can only ever touch records positively marked as visitor data.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import (
    PublicDemoConfigurationError,
    Settings,
    assert_public_demo_is_safe,
)
from app.core.rate_limit import _MAX_TRACKED_CLIENTS, FixedWindowLimiter, client_identity
from app.models.campaign import Campaign
from app.models.enums import CampaignProtection
from app.scripts.cleanup_public_demo import cleanup, find_expired_visitor_campaigns
from app.services.protection import SHOWCASE_READONLY_MESSAGE
from tests.factories import survey_csv
from tests.test_survey_api import make_campaign, upload

pytestmark = pytest.mark.usefixtures("fake_analyzer_env")


def demo_settings(**overrides) -> Settings:
    base = {
        "PUBLIC_DEMO_MODE": True,
        "LLM_PROVIDER": "fake",
        "SURVEY_ANALYZER_PROVIDER": "fake",
        "CORS_ORIGINS": "https://demo.example",
    }
    base.update(overrides)
    return Settings(**base)


def protect(db: Session, campaign_id: str, level: CampaignProtection) -> None:
    """Mark a campaign, committing so the request session sees it."""
    campaign = db.get(Campaign, campaign_id)
    campaign.protection = level
    db.commit()


class TestFailClosedStartup:
    def test_a_fake_only_configuration_starts(self) -> None:
        assert_public_demo_is_safe(demo_settings())

    @pytest.mark.parametrize(
        ("overrides", "expected"),
        [
            ({"LLM_PROVIDER": "openai"}, "LLM_PROVIDER"),
            ({"LLM_PROVIDER": "disabled"}, "LLM_PROVIDER"),
            ({"SURVEY_ANALYZER_PROVIDER": "huggingface"}, "SURVEY_ANALYZER_PROVIDER"),
            ({"SURVEY_ANALYZER_PROVIDER": "disabled"}, "SURVEY_ANALYZER_PROVIDER"),
            ({"CORS_ORIGINS": "*"}, "CORS_ORIGINS"),
        ],
    )
    def test_an_unsafe_configuration_refuses_to_start(self, overrides, expected) -> None:
        with pytest.raises(PublicDemoConfigurationError) as raised:
            assert_public_demo_is_safe(demo_settings(**overrides))
        assert expected in str(raised.value)

    def test_the_refusal_names_settings_not_values(self) -> None:
        """A startup error is a log line in a hosting dashboard. It may name
        the setting that is wrong; it may never echo a secret."""
        with pytest.raises(PublicDemoConfigurationError) as raised:
            assert_public_demo_is_safe(
                demo_settings(LLM_PROVIDER="openai", OPENAI_API_KEY="sk-not-a-real-key")
            )
        assert "sk-not-a-real-key" not in str(raised.value)

    def test_local_development_is_unaffected(self) -> None:
        """Without public-demo mode the check does nothing at all, so a
        developer can still run `disabled`, `fake`, or a live provider."""
        assert_public_demo_is_safe(Settings(LLM_PROVIDER="disabled"))
        assert_public_demo_is_safe(
            Settings(LLM_PROVIDER="openai", SURVEY_ANALYZER_PROVIDER="huggingface")
        )

    @pytest.mark.parametrize(
        "origin", ["not-a-url", "ftp://example.com", "https://example.com/app", "https://"]
    )
    def test_a_malformed_cors_origin_fails_configuration(self, origin: str) -> None:
        with pytest.raises(Exception) as raised:
            Settings(CORS_ORIGINS=origin)
        assert "CORS_ORIGINS" in str(raised.value)

    def test_ordinary_origins_are_accepted(self) -> None:
        settings = Settings(CORS_ORIGINS="http://localhost:5173,https://demo.example")
        assert settings.cors_origins == ["http://localhost:5173", "https://demo.example"]


class TestShowcaseProtection:
    """Every mutation path that can reach a protected campaign."""

    def _showcase(self, client: TestClient, db_session: Session, title: str) -> dict:
        campaign = make_campaign(client, title=title)
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)
        return campaign

    def test_the_showcase_stays_readable(self, client: TestClient, db_session: Session) -> None:
        campaign = self._showcase(client, db_session, "Fictional Showcase Read Probe")

        assert client.get(f"/api/v1/campaigns/{campaign['id']}").status_code == 200
        assert client.get("/api/v1/campaigns").status_code == 200
        assert client.get(f"/api/v1/campaigns/{campaign['id']}/survey-datasets").status_code == 200
        assert (
            client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).status_code
            == 200
        )

    def test_campaign_update_and_delete_are_refused(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign = self._showcase(client, db_session, "Fictional Showcase Campaign Probe")

        patched = client.patch(
            f"/api/v1/campaigns/{campaign['id']}", json={"title": "Renamed by a visitor"}
        )
        deleted = client.delete(f"/api/v1/campaigns/{campaign['id']}")

        assert patched.status_code == 403
        assert patched.json()["detail"] == SHOWCASE_READONLY_MESSAGE
        assert deleted.status_code == 403
        db_session.expire_all()
        assert db_session.get(Campaign, campaign["id"]).title != "Renamed by a visitor"

    def test_segment_mutations_are_refused(self, client: TestClient, db_session: Session) -> None:
        campaign = make_campaign(client, title="Fictional Showcase Segment Probe")
        created = client.post(
            f"/api/v1/campaigns/{campaign['id']}/segments",
            json={
                "name": "Synthetic riders",
                "perspective": "Synthetic perspective for a protection test.",
                "priorities": [],
                "concerns": [],
                "information_needs": [],
            },
        ).json()
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)

        assert (
            client.post(
                f"/api/v1/campaigns/{campaign['id']}/segments",
                json={
                    "name": "Another segment",
                    "perspective": "Synthetic perspective.",
                    "priorities": [],
                    "concerns": [],
                    "information_needs": [],
                },
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/v1/campaigns/{campaign['id']}/segments/{created['id']}",
                json={"name": "Renamed"},
            ).status_code
            == 403
        )
        assert (
            client.delete(
                f"/api/v1/campaigns/{campaign['id']}/segments/{created['id']}"
            ).status_code
            == 403
        )

    def test_message_generation_is_refused(
        self, client: TestClient, db_session: Session, fake_provider_env: None
    ) -> None:
        campaign = make_campaign(client, title="Fictional Showcase Generation Probe")
        segment = client.post(
            f"/api/v1/campaigns/{campaign['id']}/segments",
            json={
                "name": "Synthetic riders",
                "perspective": "Synthetic perspective for a protection test.",
                "priorities": [],
                "concerns": [],
                "information_needs": [],
            },
        ).json()
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)

        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json={
                "segment_ids": [segment["id"]],
                "channel": "community_update",
                "objective": "explain_proposal",
                "variants_per_segment": 1,
            },
        )
        assert response.status_code == 403

    def test_variant_review_and_edit_are_refused(
        self, client: TestClient, db_session: Session, fake_provider_env: None
    ) -> None:
        campaign = make_campaign(client, title="Fictional Showcase Review Probe")
        segment = client.post(
            f"/api/v1/campaigns/{campaign['id']}/segments",
            json={
                "name": "Synthetic riders",
                "perspective": "Synthetic perspective for a protection test.",
                "priorities": [],
                "concerns": [],
                "information_needs": [],
            },
        ).json()
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json={
                "segment_ids": [segment["id"]],
                "channel": "community_update",
                "objective": "explain_proposal",
                "variants_per_segment": 1,
            },
        ).json()
        variant = run["variants"][0]
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)

        approved = client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}",
            json={"action": "approve"},
        )
        edited = client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}",
            json={
                "action": "edit",
                "human_edited_text": "A visitor rewrote this synthetic candidate entirely.",
            },
        )
        retried = client.post(f"/api/v1/message-runs/{run['id']}/retry")

        assert approved.status_code == 403
        assert edited.status_code == 403
        assert retried.status_code == 403

    def test_survey_import_analysis_correction_and_deletion_are_refused(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign = make_campaign(client, title="Fictional Showcase Survey Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]
        analysed = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()
        response_id = analysed["responses"][0]["id"]
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)

        imported = upload(client, campaign["id"], survey_csv(), name="Another import")
        # A succeeded dataset already refuses re-analysis; import a second one
        # first so the analysis path is reached with a *protected* campaign.
        corrected = client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/{response_id}/sentiment",
            json={"sentiment": "negative"},
        )
        cleared = client.delete(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/{response_id}/sentiment"
        )
        deleted = client.delete(f"/api/v1/survey-datasets/{dataset['id']}")

        assert imported.status_code == 403
        assert corrected.status_code == 403
        assert cleared.status_code == 403
        assert deleted.status_code == 403
        assert deleted.json()["detail"] == SHOWCASE_READONLY_MESSAGE

    def test_analysis_of_a_protected_pending_dataset_is_refused(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign = make_campaign(client, title="Fictional Showcase Analysis Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)

        response = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze")
        assert response.status_code == 403

    def test_protection_says_read_only_before_it_says_busy(
        self, client: TestClient, db_session: Session
    ) -> None:
        """Order matters: a showcase dataset should explain that it is
        read-only, not that it is currently being analysed."""
        from app.models.enums import SurveyDatasetStatus
        from app.models.survey_dataset import SurveyDataset

        campaign = make_campaign(client, title="Fictional Showcase Order Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]
        stored = db_session.get(SurveyDataset, dataset["id"])
        stored.status = SurveyDatasetStatus.RUNNING
        db_session.get(Campaign, campaign["id"]).protection = CampaignProtection.SHOWCASE
        db_session.commit()

        response = client.delete(f"/api/v1/survey-datasets/{dataset['id']}")
        assert response.status_code == 403
        assert response.json()["detail"] == SHOWCASE_READONLY_MESSAGE


class TestOrdinaryRecordsAreUnaffected:
    def test_an_ordinary_campaign_is_fully_mutable(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Ordinary Record Probe")

        assert (
            client.patch(
                f"/api/v1/campaigns/{campaign['id']}", json={"title": "Renamed normally"}
            ).status_code
            == 200
        )
        assert client.delete(f"/api/v1/campaigns/{campaign['id']}").status_code == 204

    def test_the_api_reports_the_stored_protection(
        self, client: TestClient, db_session: Session
    ) -> None:
        """The schema field must be *mapped*, not merely declared.

        An earlier version added `protection` to the response model but not to
        `to_summary`, so every campaign reported `none` while the database said
        `showcase` — and the read-only UI silently offered edit controls.
        """
        campaign = make_campaign(client, title="Fictional Protection Mapping Probe")
        protect(db_session, campaign["id"], CampaignProtection.SHOWCASE)

        detail = client.get(f"/api/v1/campaigns/{campaign['id']}").json()
        listed = client.get("/api/v1/campaigns", params={"q": "Protection Mapping"}).json()

        assert detail["protection"] == "showcase"
        assert listed["items"][0]["protection"] == "showcase"

    def test_every_existing_campaign_defaults_to_none(self, client: TestClient, db_session) -> None:
        """The migration gives existing rows `none`, which is neither protected
        nor disposable."""
        campaign = make_campaign(client, title="Fictional Default Protection Probe")
        stored = db_session.get(Campaign, campaign["id"])
        assert stored.protection is CampaignProtection.NONE


class TestVisitorCleanupScope:
    def _campaign(self, db: Session, title: str, protection: CampaignProtection, age_hours: int):
        campaign = Campaign(
            title=title,
            issue_area="Transit",
            jurisdiction="Fictional City",
            objective="Synthetic campaign for a cleanup-scope test.",
            background="Synthetic background for a cleanup-scope test.",
            proposed_action="None. This campaign exists for a cleanup test.",
            protection=protection,
        )
        db.add(campaign)
        db.flush()
        campaign.created_at = datetime.now(UTC) - timedelta(hours=age_hours)
        db.flush()
        return campaign

    def test_only_expired_visitor_campaigns_are_matched(self, db_session: Session) -> None:
        visitor_old = self._campaign(db_session, "Visitor old", CampaignProtection.VISITOR, 48)
        self._campaign(db_session, "Visitor fresh", CampaignProtection.VISITOR, 1)
        self._campaign(db_session, "Showcase old", CampaignProtection.SHOWCASE, 48)
        self._campaign(db_session, "Ordinary old", CampaignProtection.NONE, 999)

        matched = find_expired_visitor_campaigns(db_session, older_than_hours=24)

        assert [campaign.id for campaign in matched] == [visitor_old.id]

    def test_a_dry_run_deletes_nothing(self, db_session: Session) -> None:
        self._campaign(db_session, "Visitor old", CampaignProtection.VISITOR, 48)
        before = db_session.scalar(select(func.count()).select_from(Campaign))

        result = cleanup(db_session, older_than_hours=24, confirm=False)

        assert result == {"matched": 1, "deleted": 0}
        assert db_session.scalar(select(func.count()).select_from(Campaign)) == before

    def test_confirmed_cleanup_removes_only_visitor_records(self, db_session: Session) -> None:
        visitor = self._campaign(db_session, "Visitor old", CampaignProtection.VISITOR, 48)
        showcase = self._campaign(db_session, "Showcase old", CampaignProtection.SHOWCASE, 48)
        ordinary = self._campaign(db_session, "Ordinary old", CampaignProtection.NONE, 999)

        result = cleanup(db_session, older_than_hours=24, confirm=True)

        assert result == {"matched": 1, "deleted": 1}
        db_session.expire_all()
        assert db_session.get(Campaign, visitor.id) is None
        assert db_session.get(Campaign, showcase.id) is not None
        assert db_session.get(Campaign, ordinary.id) is not None

    def test_cleanup_is_idempotent(self, db_session: Session) -> None:
        self._campaign(db_session, "Visitor old", CampaignProtection.VISITOR, 48)

        first = cleanup(db_session, older_than_hours=24, confirm=True)
        second = cleanup(db_session, older_than_hours=24, confirm=True)

        assert first["deleted"] == 1
        assert second == {"matched": 0, "deleted": 0}

    def test_an_ordinary_record_is_never_a_candidate_however_old(self, db_session: Session) -> None:
        """The guard that matters: 'temporary' is a positive marker, not the
        absence of protection."""
        ordinary = self._campaign(db_session, "Ordinary ancient", CampaignProtection.NONE, 10_000)

        cleanup(db_session, older_than_hours=1, confirm=True)

        db_session.expire_all()
        assert db_session.get(Campaign, ordinary.id) is not None


class TestRateLimiter:
    def test_it_allows_up_to_the_limit_then_refuses(self) -> None:
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])

        for _ in range(5):
            assert limiter.check("1.2.3.4", "mutations", limit=5, window_seconds=60) is None
        retry_after = limiter.check("1.2.3.4", "mutations", limit=5, window_seconds=60)

        assert retry_after is not None
        assert retry_after > 0

    def test_the_window_reopens_when_time_passes(self) -> None:
        """Deterministic through the injected clock — no sleeping."""
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])
        for _ in range(3):
            limiter.check("1.2.3.4", "mutations", limit=3, window_seconds=60)
        assert limiter.check("1.2.3.4", "mutations", limit=3, window_seconds=60) is not None

        now[0] += 61
        assert limiter.check("1.2.3.4", "mutations", limit=3, window_seconds=60) is None

    def test_clients_are_counted_separately(self) -> None:
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])
        limiter.check("1.1.1.1", "mutations", limit=1, window_seconds=60)

        assert limiter.check("1.1.1.1", "mutations", limit=1, window_seconds=60) is not None
        assert limiter.check("2.2.2.2", "mutations", limit=1, window_seconds=60) is None

    def test_buckets_are_counted_separately(self) -> None:
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])
        limiter.check("1.1.1.1", "expensive", limit=1, window_seconds=3600)

        assert limiter.check("1.1.1.1", "expensive", limit=1, window_seconds=3600) is not None
        assert limiter.check("1.1.1.1", "mutations", limit=1, window_seconds=60) is None

    def test_memory_stays_bounded_under_a_distinct_address_flood(self) -> None:
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])

        for index in range(_MAX_TRACKED_CLIENTS + 500):
            limiter.check(f"10.0.{index // 256}.{index % 256}", "m", limit=5, window_seconds=60)

        assert limiter.tracked <= _MAX_TRACKED_CLIENTS

    def test_a_short_window_never_evicts_a_long_one(self) -> None:
        """The defect this guards: eviction once judged every entry by the
        calling bucket's length, so a 60-second check deleted the 3600-second
        expensive counters and the hourly limit could be reset by waiting a
        minute and making any cheap mutation."""
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])
        limiter.check("1.1.1.1", "expensive", limit=1, window_seconds=3600)

        now[0] += 120
        # A fresh short window, which also triggers eviction.
        limiter.check("1.1.1.1", "mutations", limit=30, window_seconds=60)

        # The hourly counter must still be spent.
        assert limiter.check("1.1.1.1", "expensive", limit=1, window_seconds=3600) is not None

    def test_expired_windows_are_dropped(self) -> None:
        now = [1000.0]
        limiter = FixedWindowLimiter(clock=lambda: now[0])
        for index in range(50):
            limiter.check(f"10.0.0.{index}", "m", limit=5, window_seconds=60)

        now[0] += 120
        limiter.check("192.168.0.1", "m", limit=5, window_seconds=60)

        assert limiter.tracked == 1


class TestClientIdentity:
    def _request(self, headers: dict[str, str], peer: str = "10.0.0.1"):
        from starlette.datastructures import Headers
        from starlette.requests import Request

        scope = {
            "type": "http",
            "headers": Headers(headers).raw,
            "client": (peer, 12345),
            "method": "POST",
            "path": "/",
            "query_string": b"",
        }
        return Request(scope)

    def test_a_forwarded_header_is_ignored_without_a_trusted_proxy(self) -> None:
        """The default. A client connecting directly controls this header, so
        believing it would let anyone mint a fresh identity per request."""
        request = self._request({"x-forwarded-for": "1.2.3.4"}, peer="203.0.113.9")
        assert client_identity(request, trusted_proxy_hops=0) == "203.0.113.9"

    def test_one_trusted_hop_reads_the_client_address(self) -> None:
        request = self._request({"x-forwarded-for": "1.2.3.4"}, peer="10.0.0.1")
        assert client_identity(request, trusted_proxy_hops=1) == "1.2.3.4"

    def test_the_client_entry_wins_over_later_proxy_hops(self) -> None:
        """The left-most entry is the identity, even though a caller who sets
        the header can choose it.

        Counting in from the right is the more suspicious reading and was what
        this did originally. It fails on a real edge: Railway terminates TLS on
        a rotating fleet, so the right-most entry changes between requests and
        nothing ever shares a bucket. Measured against the deployment, 40
        requests in 11 seconds all passed a limit of 30 per minute. A limiter
        that never binds is worse than a spoofable one.
        """
        request = self._request({"x-forwarded-for": "9.9.9.9, 1.2.3.4"}, peer="10.0.0.1")
        assert client_identity(request, trusted_proxy_hops=1) == "9.9.9.9"

    def test_a_rotating_edge_still_shares_one_bucket(self) -> None:
        """The regression itself: same client, different terminating proxy."""
        identities = {
            client_identity(
                self._request({"x-forwarded-for": f"1.2.3.4, 10.0.0.{n}"}, peer=f"10.0.0.{n}"),
                trusted_proxy_hops=1,
            )
            for n in range(1, 21)
        }
        assert identities == {"1.2.3.4"}

    def test_a_missing_client_never_raises(self) -> None:
        from starlette.requests import Request

        scope = {
            "type": "http",
            "headers": [],
            "client": None,
            "method": "POST",
            "path": "/",
            "query_string": b"",
        }
        assert client_identity(Request(scope), trusted_proxy_hops=0) == "unknown"
