"""Regression tests for the Phase 2A correction pass.

Each class here pins one defect the external audit found. They are grouped by
defect rather than by module so a future reader can see, per finding, exactly
what proves it stays fixed.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.ai.contracts import (
    GenerationBatchV1,
    InputSnapshotV1,
    ProviderMetadataV1,
    SnapshotSegmentV1,
)
from app.ai.fake_provider import FakeMessageProvider
from app.ai.prompts import build_context_block
from app.ai.provider import ProviderCall
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from app.services.message_runs import STORED_PAYLOAD_ERROR_MESSAGE
from tests.factories import message_run_payload
from tests.test_message_runs_api import (
    install_provider,  # noqa: F401 - fixture
    make_campaign,
)

pytestmark = pytest.mark.usefixtures("fake_provider_env")


def create_run(client: TestClient, campaign_id: str, segment_ids: list[str], **overrides) -> dict:
    return client.post(
        f"/api/v1/campaigns/{campaign_id}/message-runs",
        json=message_run_payload(segment_ids, **overrides),
    ).json()


# --- Defect 1: generation reference integrity --------------------------------


class TestReferenceIntegrity:
    def test_a_swapped_segment_ref_cannot_persist_a_mismatched_pair(
        self,
        client: TestClient,
        db_session: Session,
        install_provider,  # noqa: F811
    ) -> None:
        """At the API level: a swap must write nothing at all."""

        class SwappedSegmentRefs(FakeMessageProvider):
            def generate_batch(self, request):
                call = super().generate_batch(request)
                swap = {"segment_1": "segment_2", "segment_2": "segment_1"}
                variants = [
                    variant.model_copy(update={"segment_ref": swap[variant.segment_ref]})
                    for variant in call.payload.variants
                ]
                return ProviderCall(payload=GenerationBatchV1(variants=variants), usage=call.usage)

        install_provider(SwappedSegmentRefs())

        campaign, segment_ids = make_campaign(client, title="Fictional Swap Probe")
        body = create_run(client, campaign["id"], segment_ids)

        assert body["status"] == "failed"
        assert body["error_code"] == "invalid_output"
        assert body["variants"] == []
        assert body["finished_at"] is not None
        assert body["provider_metadata"]["provider_call_count"] == 1
        assert db_session.scalars(select(MessageVariant)).all() == []

    def test_an_unknown_segment_ref_leaves_no_running_run(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        class UnknownSegmentRef(FakeMessageProvider):
            def generate_batch(self, request):
                call = super().generate_batch(request)
                variants = [
                    variant.model_copy(update={"segment_ref": "segment_3"})
                    for variant in call.payload.variants
                ]
                return ProviderCall(payload=GenerationBatchV1(variants=variants), usage=call.usage)

        install_provider(UnknownSegmentRef())

        campaign, segment_ids = make_campaign(client, title="Fictional Unknown Ref Probe")
        body = create_run(client, campaign["id"], segment_ids)

        assert body["status"] == "failed"
        assert body["error_code"] == "invalid_output"
        assert body["error_message"]
        assert body["variant_count"] == 0

    def test_every_persisted_variant_matches_its_snapshot_segment(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Identity Probe")
        body = create_run(client, campaign["id"], segment_ids)

        by_id = {
            segment["segment_id"]: segment["name"] for segment in body["input_snapshot"]["segments"]
        }
        for variant in body["variants"]:
            assert variant["segment_name_snapshot"] == by_id[variant["audience_segment_id"]]


class TestModelVisibleProjectionHasNoIds:
    def test_build_context_block_contains_no_uuid_strings(self) -> None:
        """The snapshot is a provenance envelope; the projection excludes ids.

        A UUID reaching the prompt would invite the model to echo one back,
        which is precisely the identity path this design forbids.
        """
        campaign_id = uuid.uuid4()
        segment_ids = [uuid.uuid4(), uuid.uuid4()]
        snapshot = InputSnapshotV1(
            campaign_id=campaign_id,
            campaign_title="Fictional Projection Probe",
            issue_area="Pedestrian safety",
            jurisdiction="Cedar Hollow (fictional)",
            objective="Reduce risk on three school routes within one budget cycle.",
            background="Synthetic scenario describing three crossings for this demo.",
            proposed_action="Propose a phased crosswalk upgrade at three routes.",
            key_facts=["Three crossings identified"],
            guardrails=["No partisan framing"],
            segments=[
                SnapshotSegmentV1(
                    ref=f"segment_{index + 1}",
                    segment_id=segment_id,
                    name=f"Synthetic Segment {index + 1}",
                    perspective="A synthetic perspective for this demo.",
                )
                for index, segment_id in enumerate(segment_ids)
            ],
            channel="community_update",
            message_objective="explain_proposal",
            guidance="Keep it plain.",
            synthetic_declaration="Everything here is fictional and synthetic.",
        )

        block = build_context_block(snapshot)

        for identifier in [campaign_id, *segment_ids]:
            assert str(identifier) not in block
            assert str(identifier).replace("-", "") not in block


# --- Defect 2: versioned reads --------------------------------------------


class TestSnapshotContractStrictness:
    def test_segment_refs_must_be_sequential_and_in_order(self) -> None:
        with pytest.raises(ValidationError):
            InputSnapshotV1(
                campaign_id=uuid.uuid4(),
                campaign_title="T",
                issue_area="I",
                jurisdiction="J",
                objective="Objective text",
                background="Background text",
                proposed_action="Action text",
                segments=[
                    SnapshotSegmentV1(
                        ref="segment_2", segment_id=uuid.uuid4(), name="B", perspective="p"
                    ),
                    SnapshotSegmentV1(
                        ref="segment_1", segment_id=uuid.uuid4(), name="A", perspective="p"
                    ),
                ],
                channel="community_update",
                message_objective="explain_proposal",
                synthetic_declaration="d",
            )

    def test_segment_ids_must_be_unique(self) -> None:
        shared = uuid.uuid4()
        with pytest.raises(ValidationError):
            InputSnapshotV1(
                campaign_id=uuid.uuid4(),
                campaign_title="T",
                issue_area="I",
                jurisdiction="J",
                objective="Objective text",
                background="Background text",
                proposed_action="Action text",
                segments=[
                    SnapshotSegmentV1(
                        ref="segment_1", segment_id=shared, name="A", perspective="p"
                    ),
                    SnapshotSegmentV1(
                        ref="segment_2", segment_id=shared, name="B", perspective="p"
                    ),
                ],
                channel="community_update",
                message_objective="explain_proposal",
                synthetic_declaration="d",
            )


class TestRunningMetadataIsAlreadyValid:
    def test_a_running_run_carries_versioned_metadata_not_an_empty_object(
        self, client: TestClient, db_session: Session
    ) -> None:
        """A bare {} declares no version, and every read dispatches on one."""
        campaign, segment_ids = make_campaign(client, title="Fictional Running Metadata Probe")
        body = create_run(client, campaign["id"], segment_ids)

        run = db_session.get(MessageRun, uuid.UUID(body["id"]))
        metadata = ProviderMetadataV1.model_validate(run.provider_metadata)
        assert metadata.schema_version == "v1"
        assert metadata.provider == "fake"

    def test_the_column_has_no_unversioned_server_default(self, db_session: Session) -> None:
        default = db_session.execute(
            text(
                "SELECT column_default FROM information_schema.columns "
                "WHERE table_name='message_runs' AND column_name='provider_metadata'"
            )
        ).scalar()
        assert default is None


class TestCorruptedPayloadsFailClosed:
    """Every persisted payload family, corrupted four ways."""

    CORRUPTIONS = {
        "missing_version": lambda payload: {
            k: v for k, v in payload.items() if k != "schema_version"
        },
        "unknown_version": lambda payload: payload | {"schema_version": "v99"},
        "extra_field": lambda payload: payload | {"unexpected_field": "x"},
        "wrong_type": lambda payload: payload | {"schema_version": 1},
    }

    def _corrupt_run_column(self, db_session: Session, run_id: str, column: str, mode: str) -> None:
        run = db_session.get(MessageRun, uuid.UUID(run_id))
        payload = dict(getattr(run, column))
        setattr(run, column, self.CORRUPTIONS[mode](payload))
        db_session.commit()

    @pytest.mark.parametrize("column", ["input_snapshot", "provider_metadata"])
    @pytest.mark.parametrize("mode", list(CORRUPTIONS))
    def test_corrupt_run_payload_returns_a_sanitized_500(
        self, client: TestClient, db_session: Session, column: str, mode: str
    ) -> None:
        campaign, segment_ids = make_campaign(client, title=f"Fictional Corrupt {column} {mode}")
        run = create_run(client, campaign["id"], segment_ids)
        self._corrupt_run_column(db_session, run["id"], column, mode)

        response = client.get(f"/api/v1/message-runs/{run['id']}")

        assert response.status_code == 500
        assert response.json()["detail"] == STORED_PAYLOAD_ERROR_MESSAGE
        body = str(response.json())
        assert "schema_version" not in body
        assert "Traceback" not in body

    @pytest.mark.parametrize("column", ["critique", "original_claim_scan"])
    @pytest.mark.parametrize("mode", ["unknown_version", "extra_field"])
    def test_corrupt_variant_payload_returns_a_sanitized_500(
        self, client: TestClient, db_session: Session, column: str, mode: str
    ) -> None:
        campaign, segment_ids = make_campaign(client, title=f"Fictional Corrupt {column} {mode}")
        run = create_run(client, campaign["id"], segment_ids)

        variant = db_session.scalar(
            select(MessageVariant).where(MessageVariant.run_id == uuid.UUID(run["id"]))
        )
        payload = dict(getattr(variant, column))
        setattr(variant, column, self.CORRUPTIONS[mode](payload))
        db_session.commit()

        response = client.get(f"/api/v1/message-runs/{run['id']}")
        assert response.status_code == 500
        assert response.json()["detail"] == STORED_PAYLOAD_ERROR_MESSAGE

    def test_a_corrupt_payload_blocks_retry_and_creates_no_run(
        self,
        client: TestClient,
        db_session: Session,
        install_provider,  # noqa: F811
    ) -> None:
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title="Fictional Corrupt Retry Probe")
        run = create_run(client, campaign["id"], segment_ids)
        assert run["status"] == "failed"

        self._corrupt_run_column(db_session, run["id"], "input_snapshot", "unknown_version")
        before = len(db_session.scalars(select(MessageRun)).all())

        install_provider()
        response = client.post(f"/api/v1/message-runs/{run['id']}/retry")

        assert response.status_code == 500
        db_session.expire_all()
        assert len(db_session.scalars(select(MessageRun)).all()) == before

    def test_reads_go_through_the_registry_and_return_normalised_payloads(
        self, client: TestClient
    ) -> None:
        """A response may only contain fields the contract defines."""
        campaign, segment_ids = make_campaign(client, title="Fictional Normalised Read Probe")
        body = create_run(client, campaign["id"], segment_ids)

        assert set(body["provider_metadata"]) == set(ProviderMetadataV1.model_fields)
        assert set(body["input_snapshot"]) == set(InputSnapshotV1.model_fields)


# --- Defect 3: retry reuses the original snapshot ---------------------------


class TestRetrySnapshotFidelity:
    def _failed_run(self, client: TestClient, install_provider, title: str):  # noqa: F811
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title=title)
        run = create_run(client, campaign["id"], segment_ids)
        assert run["status"] == "failed"
        return campaign, segment_ids, run

    def test_retry_reuses_the_source_snapshot_after_the_campaign_is_edited(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        campaign, segment_ids, source = self._failed_run(
            client, install_provider, "Fictional Retry Fidelity Probe"
        )

        client.patch(
            f"/api/v1/campaigns/{campaign['id']}",
            json={
                "title": "COMPLETELY DIFFERENT EDITED TITLE",
                "proposed_action": "An entirely different proposed action written after the run.",
                "key_facts": ["An edited fact that did not exist at run time"],
            },
        )
        client.patch(
            f"/api/v1/campaigns/{campaign['id']}/segments/{segment_ids[0]}",
            json={"name": "Edited Segment Name"},
        )

        install_provider()
        retried = client.post(f"/api/v1/message-runs/{source['id']}/retry").json()

        assert retried["input_snapshot"] == source["input_snapshot"]
        assert retried["input_snapshot"]["campaign_title"] != "COMPLETELY DIFFERENT EDITED TITLE"
        assert "An edited fact" not in str(retried["input_snapshot"]["key_facts"])
        assert all(
            segment["name"] != "Edited Segment Name"
            for segment in retried["input_snapshot"]["segments"]
        )

    def test_generated_output_uses_the_old_snapshot_values(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        campaign, segment_ids, source = self._failed_run(
            client, install_provider, "Fictional Retry Output Probe"
        )
        client.patch(
            f"/api/v1/campaigns/{campaign['id']}",
            json={"title": "EDITED TITLE THAT MUST NOT APPEAR"},
        )

        install_provider()
        retried = client.post(f"/api/v1/message-runs/{source['id']}/retry").json()

        generated = " ".join(variant["original_text"] for variant in retried["variants"])
        assert "EDITED TITLE THAT MUST NOT APPEAR" not in generated
        assert "Fictional Retry Output Probe" in generated

    def test_retry_top_level_fields_agree_with_the_preserved_snapshot(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title="Fictional Retry Agreement Probe")
        source = create_run(
            client, campaign["id"], segment_ids, channel="faq_answer", guidance="Be brief."
        )

        install_provider()
        retried = client.post(f"/api/v1/message-runs/{source['id']}/retry").json()

        assert retried["channel"] == retried["input_snapshot"]["channel"] == "faq_answer"
        assert retried["objective"] == retried["input_snapshot"]["message_objective"]
        assert retried["guidance"] == retried["input_snapshot"]["guidance"] == "Be brief."

    def test_retry_is_refused_when_a_snapshotted_segment_was_deleted(
        self,
        client: TestClient,
        db_session: Session,
        install_provider,  # noqa: F811
    ) -> None:
        campaign, segment_ids, source = self._failed_run(
            client, install_provider, "Fictional Retry Missing Segment Probe"
        )
        client.delete(f"/api/v1/campaigns/{campaign['id']}/segments/{segment_ids[0]}")

        before = len(db_session.scalars(select(MessageRun)).all())
        install_provider()
        response = client.post(f"/api/v1/message-runs/{source['id']}/retry")

        assert response.status_code == 409
        assert "no longer available" in response.json()["detail"]
        db_session.expire_all()
        assert len(db_session.scalars(select(MessageRun)).all()) == before
        assert client.get(f"/api/v1/message-runs/{source['id']}").json()["status"] == "failed"


# --- Defect 4: retry chain and concurrency ----------------------------------


class TestRetryChain:
    def _failed_run(self, client: TestClient, install_provider, title: str):  # noqa: F811
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title=title)
        return create_run(client, campaign["id"], segment_ids)

    def test_a_second_retry_of_the_same_source_is_refused(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        source = self._failed_run(client, install_provider, "Fictional Chain Second Probe")

        install_provider(fail_stage="generate")
        first = client.post(f"/api/v1/message-runs/{source['id']}/retry")
        assert first.status_code == 201

        second = client.post(f"/api/v1/message-runs/{source['id']}/retry")
        assert second.status_code == 409
        assert "already been retried" in second.json()["detail"]

    def test_retrying_a_failed_retry_extends_the_chain(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        source = self._failed_run(client, install_provider, "Fictional Chain Extend Probe")

        install_provider(fail_stage="generate")
        child = client.post(f"/api/v1/message-runs/{source['id']}/retry").json()

        install_provider()
        grandchild = client.post(f"/api/v1/message-runs/{child['id']}/retry").json()

        assert child["retry_of_run_id"] == source["id"]
        assert grandchild["retry_of_run_id"] == child["id"]
        assert grandchild["status"] == "succeeded"

    def test_the_database_refuses_a_duplicate_direct_child(
        self,
        client: TestClient,
        db_session: Session,
        install_provider,  # noqa: F811
    ) -> None:
        """Structural, not merely checked in application code."""
        from sqlalchemy.exc import IntegrityError

        source = self._failed_run(client, install_provider, "Fictional Chain Unique Probe")
        install_provider(fail_stage="generate")
        client.post(f"/api/v1/message-runs/{source['id']}/retry")

        db_session.expire_all()
        original = db_session.get(MessageRun, uuid.UUID(source["id"]))
        duplicate = MessageRun(
            campaign_id=original.campaign_id,
            retry_of_run_id=original.id,
            status="failed",
            channel=original.channel,
            objective=original.objective,
            variants_per_segment=1,
            input_snapshot=original.input_snapshot,
            provider_metadata=original.provider_metadata,
            provider="fake",
            model="deterministic-v1",
            prompt_version="x",
            schema_version="v1",
            error_code="provider_error",
            error_message="x",
            started_at=datetime.now(UTC),
            finished_at=datetime.now(UTC),
        )
        db_session.add(duplicate)
        with pytest.raises(IntegrityError):
            db_session.flush()
        db_session.rollback()

    def test_many_non_retry_runs_coexist(self, client: TestClient) -> None:
        """NULL retry_of_run_id must not be constrained by the unique index."""
        campaign, segment_ids = make_campaign(client, title="Fictional Chain Nulls Probe")
        for _ in range(3):
            assert create_run(client, campaign["id"], segment_ids)["status"] == "succeeded"

    def test_a_stale_source_receives_exactly_one_interrupted_event(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Chain Stale Probe")
        run_id = create_run(client, campaign["id"], segment_ids)["id"]

        run = db_session.get(MessageRun, uuid.UUID(run_id))
        run.status = "running"
        run.finished_at = None
        run.error_code = None
        run.error_message = None
        run.started_at = datetime.now(UTC) - timedelta(hours=2)
        db_session.commit()

        client.post(f"/api/v1/message-runs/{run_id}/retry")
        second = client.post(f"/api/v1/message-runs/{run_id}/retry")
        assert second.status_code == 409

        events = client.get(
            "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 100}
        ).json()["items"]
        interrupted = [
            event
            for event in events
            if event["event_type"] == "message_run.failed" and event["entity_id"] == run_id
        ]
        assert len(interrupted) == 1
