"""Tests for the Message Studio run endpoints."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.fake_provider import FakeMessageProvider
from app.models.message_run import MessageRun
from tests.factories import campaign_payload, message_run_payload, segment_payload

pytestmark = pytest.mark.usefixtures("fake_provider_env")


def make_campaign(client: TestClient, *, title: str, segments: int = 2) -> tuple[dict, list[str]]:
    campaign = client.post("/api/v1/campaigns", json=campaign_payload(title=title)).json()
    segment_ids = []
    for index in range(segments):
        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/segments",
            json=segment_payload(name=f"Synthetic Segment {index + 1}"),
        )
        segment_ids.append(response.json()["id"])
    return campaign, segment_ids


@pytest.fixture
def install_provider(monkeypatch: pytest.MonkeyPatch):
    """Install a pre-configured fake provider for one test.

    Failure injection lives in the fake's constructor and is reachable only
    from a fixture like this one — never from a request field or an
    environment variable, so a deployment has no way to ask for a failure.
    """

    def _install(provider: FakeMessageProvider | None = None, **kwargs) -> FakeMessageProvider:
        """Install ``provider``, or a fake configured from ``kwargs``.

        Accepting an instance lets a test supply a subclass that mutates
        provider output, without reaching around monkeypatch and losing
        automatic teardown.
        """
        resolved = provider if provider is not None else FakeMessageProvider(**kwargs)
        monkeypatch.setattr("app.ai.factory.get_provider", lambda settings=None: resolved)
        return resolved

    return _install


class TestConfig:
    def test_reports_the_fake_provider_as_a_deterministic_demo(self, client: TestClient) -> None:
        body = client.get("/api/v1/message-studio/config").json()
        assert body["provider"] == "fake"
        assert body["configured"] is True
        assert body["is_deterministic_demo"] is True
        assert body["max_provider_calls_per_run"] == 3

    def test_disabled_provider_reports_unconfigured_without_a_secret(
        self, client: TestClient, disabled_provider_env: None
    ) -> None:
        body = client.get("/api/v1/message-studio/config").json()
        assert body["configured"] is False
        assert body["is_deterministic_demo"] is False
        assert body["model"] == ""
        # No key, no prefix, no length — nothing about the missing secret.
        serialized = str(body).lower()
        assert "key" not in serialized and "sk-" not in serialized


class TestCreateRun:
    def test_creates_a_succeeded_run_with_a_full_trace(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Create Probe")

        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        assert response.status_code == 201
        body = response.json()
        assert body["status"] == "succeeded"
        assert body["provider"] == "fake"
        assert body["variant_count"] == 4
        assert body["is_stale"] is False
        assert body["error_code"] is None
        assert len(body["variants"]) == 4
        assert body["input_snapshot"]["schema_version"] == "v1"
        assert body["provider_metadata"]["provider_call_count"] == 3

    def test_every_variant_carries_its_segment_and_both_texts(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Trace Probe")
        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        for variant in body["variants"]:
            assert variant["audience_segment_id"] in segment_ids
            assert variant["segment_name_snapshot"]
            assert variant["original_text"]
            assert variant["original_claim_scan"]["schema_version"] == "v1"
            assert variant["review_status"] == "pending"
            # final_text is derived, never stored.
            expected = (
                variant["human_edited_text"] or variant["revised_text"] or variant["original_text"]
            )
            assert variant["final_text"] == expected

    def test_revised_variants_preserve_the_original(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Revision Probe")
        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        revised = [v for v in body["variants"] if v["workflow_status"] == "revised"]
        assert revised
        for variant in revised:
            assert variant["revision_requested"] is True
            assert variant["revised_text"] != variant["original_text"]
            assert variant["revised_claim_scan"] is not None
            assert variant["critique"]["schema_version"] == "v1"

    def test_rejects_a_segment_from_another_campaign_without_leaking_it(
        self, client: TestClient
    ) -> None:
        """The message names a count only.

        Saying "segment X was not found" would confirm or deny that X exists
        under another campaign — the same leak get_segment_or_404 avoids.
        """
        _, other_segments = make_campaign(client, title="Fictional Studio Other Campaign")
        target, target_segments = make_campaign(client, title="Fictional Studio Target Campaign")

        response = client.post(
            f"/api/v1/campaigns/{target['id']}/message-runs",
            json=message_run_payload([target_segments[0], other_segments[0]]),
        )

        assert response.status_code == 422
        detail = response.json()["detail"]
        assert other_segments[0] not in str(detail)
        assert "not available on this campaign" in str(detail)

    def test_no_run_row_is_written_when_segments_are_invalid(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign, _ = make_campaign(client, title="Fictional Studio No Partial Probe")
        before = db_session.scalars(select(MessageRun)).all()

        client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload([str(uuid.uuid4())]),
        )

        assert len(db_session.scalars(select(MessageRun)).all()) == len(before)

    @pytest.mark.parametrize(
        ("field", "value"),
        [
            ("variants_per_segment", 3),
            ("variants_per_segment", 0),
            ("channel", "email"),
            ("objective", "persuade_voters"),
        ],
    )
    def test_rejects_out_of_range_or_unknown_values(
        self, client: TestClient, field: str, value: object
    ) -> None:
        campaign, segment_ids = make_campaign(client, title=f"Fictional Studio {field} Probe")
        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids, **{field: value}),
        )
        assert response.status_code == 422

    def test_rejects_duplicate_segment_ids(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Duplicate Probe")
        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload([segment_ids[0], segment_ids[0]]),
        )
        assert response.status_code == 422

    def test_rejects_more_than_three_segments(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(
            client, title="Fictional Studio Too Many Probe", segments=4
        )
        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )
        assert response.status_code == 422

    @pytest.mark.parametrize(
        "field", ["is_synthetic", "status", "provider", "model", "id", "input_snapshot"]
    )
    def test_rejects_every_server_owned_field(self, client: TestClient, field: str) -> None:
        campaign, segment_ids = make_campaign(client, title=f"Fictional Studio {field} Guard")
        payload = message_run_payload(segment_ids)
        payload[field] = "x"
        response = client.post(f"/api/v1/campaigns/{campaign['id']}/message-runs", json=payload)
        assert response.status_code == 422
        assert any(error["loc"][-1] == field for error in response.json()["detail"])

    def test_unknown_campaign_returns_404(self, client: TestClient) -> None:
        response = client.post(
            f"/api/v1/campaigns/{uuid.uuid4()}/message-runs",
            json=message_run_payload([str(uuid.uuid4())]),
        )
        assert response.status_code == 404


class TestUnconfiguredProvider:
    def test_create_returns_503_and_writes_nothing(
        self, client: TestClient, db_session: Session, disabled_provider_env: None
    ) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Disabled Probe")
        before = len(db_session.scalars(select(MessageRun)).all())

        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        assert response.status_code == 503
        assert "not configured" in response.json()["detail"]
        assert len(db_session.scalars(select(MessageRun)).all()) == before


class TestFailureOutcomes:
    def test_generation_failure_persists_a_failed_run_with_no_variants(
        self, client: TestClient, install_provider
    ) -> None:
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Gen Fail Probe")

        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        assert body["status"] == "failed"
        assert body["error_code"] == "provider_error"
        assert body["error_message"]
        assert body["finished_at"] is not None
        assert body["variants"] == []

    def test_critique_failure_persists_a_partial_run_keeping_variants(
        self, client: TestClient, install_provider
    ) -> None:
        install_provider(fail_stage="critique")
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Crit Fail Probe")

        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        assert body["status"] == "partial"
        assert body["variant_count"] == 4
        assert all(v["workflow_status"] == "generated" for v in body["variants"])
        assert all(v["critique"] is None for v in body["variants"])

    def test_revision_failure_keeps_originals_and_critiques(
        self, client: TestClient, install_provider
    ) -> None:
        install_provider(fail_stage="revise")
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Rev Fail Probe")

        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        assert body["status"] == "partial"
        assert all(v["workflow_status"] == "critiqued" for v in body["variants"])
        assert all(v["revised_text"] is None for v in body["variants"])


class TestReadEndpoints:
    def test_list_is_newest_first_and_paginates(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio List Probe")
        created = [
            client.post(
                f"/api/v1/campaigns/{campaign['id']}/message-runs",
                json=message_run_payload(segment_ids),
            ).json()["id"]
            for _ in range(3)
        ]

        body = client.get(f"/api/v1/campaigns/{campaign['id']}/message-runs").json()
        assert body["total"] == 3
        assert [item["id"] for item in body["items"]] == list(reversed(created))

        page = client.get(
            f"/api/v1/campaigns/{campaign['id']}/message-runs", params={"limit": 1, "offset": 1}
        ).json()
        assert len(page["items"]) == 1
        assert page["items"][0]["id"] == created[1]

    def test_get_missing_run_returns_404(self, client: TestClient) -> None:
        assert client.get(f"/api/v1/message-runs/{uuid.uuid4()}").status_code == 404

    def test_get_does_not_write(self, client: TestClient, db_session: Session) -> None:
        """Reads are read-only, including the activity feed."""
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Read Only Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        before = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]
        for _ in range(3):
            client.get(f"/api/v1/message-runs/{run['id']}")
            client.get(f"/api/v1/campaigns/{campaign['id']}/message-runs")
        after = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]

        assert after == before

    def test_a_stale_running_run_is_reported_not_mutated(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Stale Probe")
        run_id = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()["id"]

        run = db_session.get(MessageRun, uuid.UUID(run_id))
        run.status = "running"
        run.finished_at = None
        run.error_code = None
        run.error_message = None
        run.started_at = datetime.now(UTC) - timedelta(hours=2)
        db_session.commit()

        body = client.get(f"/api/v1/message-runs/{run_id}").json()
        assert body["status"] == "running"
        assert body["is_stale"] is True

        db_session.expire_all()
        assert db_session.get(MessageRun, uuid.UUID(run_id)).status.value == "running"


class TestRetry:
    def test_retry_creates_a_new_linked_run_without_mutating_the_source(
        self, client: TestClient, install_provider
    ) -> None:
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Retry Probe")
        source = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()
        assert source["status"] == "failed"

        install_provider()  # a healthy provider for the retry
        retried = client.post(f"/api/v1/message-runs/{source['id']}/retry")

        assert retried.status_code == 201
        body = retried.json()
        assert body["id"] != source["id"]
        assert body["retry_of_run_id"] == source["id"]
        assert body["status"] == "succeeded"

        unchanged = client.get(f"/api/v1/message-runs/{source['id']}").json()
        assert unchanged["status"] == "failed"
        assert unchanged["variant_count"] == 0

    def test_retry_reuses_the_original_inputs(self, client: TestClient, install_provider) -> None:
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Retry Inputs Probe")
        source = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids, channel="faq_answer", guidance="Be brief."),
        ).json()

        install_provider()
        body = client.post(f"/api/v1/message-runs/{source['id']}/retry").json()

        assert body["channel"] == "faq_answer"
        assert body["guidance"] == "Be brief."
        assert {v["audience_segment_id"] for v in body["variants"]} == set(segment_ids)

    def test_retry_of_a_succeeded_run_is_rejected(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Retry Success Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        response = client.post(f"/api/v1/message-runs/{run['id']}/retry")
        assert response.status_code == 409

    def test_retry_of_a_running_run_is_rejected_until_it_goes_stale(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Retry Running Probe")
        run_id = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()["id"]

        run = db_session.get(MessageRun, uuid.UUID(run_id))
        run.status = "running"
        run.finished_at = None
        run.error_code = None
        run.error_message = None
        run.started_at = datetime.now(UTC)
        db_session.commit()

        assert client.post(f"/api/v1/message-runs/{run_id}/retry").status_code == 409

    def test_retry_of_a_stale_run_closes_the_source_as_interrupted(
        self, client: TestClient, db_session: Session
    ) -> None:
        """The source is closed out in the same write as the replacement, so
        the two are never both running."""
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Retry Stale Probe")
        run_id = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()["id"]

        run = db_session.get(MessageRun, uuid.UUID(run_id))
        run.status = "running"
        run.finished_at = None
        run.error_code = None
        run.error_message = None
        run.started_at = datetime.now(UTC) - timedelta(hours=2)
        db_session.commit()

        body = client.post(f"/api/v1/message-runs/{run_id}/retry").json()

        assert body["retry_of_run_id"] == run_id
        source = client.get(f"/api/v1/message-runs/{run_id}").json()
        assert source["status"] == "failed"
        assert source["error_code"] == "interrupted"
        assert source["is_stale"] is False


class TestCascades:
    def test_deleting_a_campaign_removes_its_runs_but_keeps_activity(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Cascade Probe")
        run_id = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()["id"]

        activity_before = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]
        assert client.delete(f"/api/v1/campaigns/{campaign['id']}").status_code == 204

        assert client.get(f"/api/v1/message-runs/{run_id}").status_code == 404
        # Activity survives the cascade, as in Phase 1: the deletion event is
        # added, and no earlier row is removed.
        after = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]
        assert after >= activity_before

    def test_deleting_a_segment_keeps_its_variants_readable(self, client: TestClient) -> None:
        """A variant must outlive the segment it was written for.

        The name snapshot is what keeps the trace readable afterwards.
        """
        campaign, segment_ids = make_campaign(client, title="Fictional Studio Segment Del Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        assert (
            client.delete(
                f"/api/v1/campaigns/{campaign['id']}/segments/{segment_ids[0]}"
            ).status_code
            == 204
        )

        body = client.get(f"/api/v1/message-runs/{run['id']}").json()
        assert body["variant_count"] == 4
        orphaned = [v for v in body["variants"] if v["audience_segment_id"] is None]
        assert len(orphaned) == 2
        assert all(v["segment_name_snapshot"] for v in orphaned)


class TestApiSurface:
    def test_there_is_no_run_delete_endpoint(self, client: TestClient) -> None:
        """The feature exists to preserve a trace; a delete button loses one."""
        spec = client.get("/openapi.json").json()
        run_path = spec["paths"]["/api/v1/message-runs/{run_id}"]
        assert set(run_path) == {"get"}

    def test_there_is_no_variant_or_run_content_write_endpoint(self, client: TestClient) -> None:
        """Variants exist only as workflow output — a client can review, never author."""
        spec = client.get("/openapi.json").json()
        message_paths = {p for p in spec["paths"] if "message" in p}
        assert message_paths == {
            "/api/v1/message-studio/config",
            "/api/v1/campaigns/{campaign_id}/message-runs",
            "/api/v1/message-runs/{run_id}",
            "/api/v1/message-runs/{run_id}/retry",
            "/api/v1/message-runs/{run_id}/variants/{variant_id}",
        }
        assert set(spec["paths"]["/api/v1/message-runs/{run_id}/variants/{variant_id}"]) == {
            "patch"
        }


class TestTransactionBoundary:
    def test_no_transaction_is_open_during_any_provider_call(
        self, client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The run must be committed before the provider is called.

        Checked two ways at every stage: the session holds no un-flushed work,
        and it is not inside its own (savepoint) transaction. In the test
        harness each ``commit()`` releases a savepoint rather than ending the
        outer transaction, so ``in_nested_transaction()`` is the analogue of
        ``in_transaction()`` in production.
        """
        observations: list[tuple[str, bool, bool]] = []

        class ProbeProvider(FakeMessageProvider):
            def _observe(self, stage: str) -> None:
                pending = bool(db_session.new or db_session.dirty or db_session.deleted)
                observations.append((stage, pending, db_session.in_nested_transaction()))

            def generate_batch(self, request):
                self._observe("generate")
                return super().generate_batch(request)

            def critique_batch(self, request):
                self._observe("critique")
                return super().critique_batch(request)

            def revise_batch(self, request):
                self._observe("revise")
                return super().revise_batch(request)

        probe = ProbeProvider()
        monkeypatch.setattr("app.ai.factory.get_provider", lambda settings=None: probe)

        campaign, segment_ids = make_campaign(client, title="Fictional Studio Txn Probe")
        response = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        assert response.status_code == 201
        assert [stage for stage, _, _ in observations] == ["generate", "critique", "revise"]
        for stage, pending, nested in observations:
            assert pending is False, f"un-flushed work was pending during {stage}"
            assert nested is False, f"a transaction was open during {stage}"
