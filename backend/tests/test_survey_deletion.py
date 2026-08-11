"""Deleting a survey dataset.

The contract has two halves, and both are checked against the database rather
than against the HTTP status alone: everything owned *exclusively* by the
dataset goes, and everything else stays — the campaign, its other datasets, its
segments, and every Message Studio record.
"""

from __future__ import annotations

import logging
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.activity_event import ActivityEvent
from app.models.audience_segment import AudienceSegment
from app.models.campaign import Campaign
from app.models.enums import ActivityEventType, SurveyDatasetStatus
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from app.services.survey_datasets import DELETE_WHILE_RUNNING_MESSAGE
from tests.factories import survey_csv
from tests.test_survey_api import make_campaign, upload

pytestmark = pytest.mark.usefixtures("fake_analyzer_env")

CANARY = "SYNTHETIC-DELETION-CANARY-DO-NOT-LEAK"


def import_dataset(client: TestClient, campaign_id: str, name: str, rows=None) -> dict:
    raw = survey_csv(rows or [("The crossings feel safer", "Riders"), ("Unclear when", None)])
    return upload(client, campaign_id, raw, name=name).json()["dataset"]


def analyze(client: TestClient, dataset_id: str) -> dict:
    return client.post(f"/api/v1/survey-datasets/{dataset_id}/analyze").json()


def delete(client: TestClient, dataset_id: str):
    return client.delete(f"/api/v1/survey-datasets/{dataset_id}")


def count(db: Session, model, **filters) -> int:
    statement = select(func.count()).select_from(model)
    for column, value in filters.items():
        statement = statement.where(getattr(model, column) == value)
    return db.scalar(statement) or 0


class TestDeletableStates:
    def test_a_pending_dataset_can_be_deleted(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign = make_campaign(client, title="Fictional Delete Pending Probe")
        dataset = import_dataset(client, campaign["id"], "Pending set")

        response = delete(client, dataset["id"])

        assert response.status_code == 204
        assert response.content == b""
        db_session.expire_all()
        assert db_session.get(SurveyDataset, dataset["id"]) is None

    def test_a_completed_dataset_can_be_deleted(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign = make_campaign(client, title="Fictional Delete Completed Probe")
        dataset = import_dataset(client, campaign["id"], "Completed set")
        assert analyze(client, dataset["id"])["status"] == "succeeded"

        assert delete(client, dataset["id"]).status_code == 204
        db_session.expire_all()
        assert db_session.get(SurveyDataset, dataset["id"]) is None

    def test_a_failed_dataset_can_be_deleted(
        self, client: TestClient, db_session: Session, install_analyzer
    ) -> None:
        from app.survey.fake_analyzer import FakeSentimentAnalyzer

        install_analyzer(FakeSentimentAnalyzer(fail_on_classify=True))
        campaign = make_campaign(client, title="Fictional Delete Failed Probe")
        dataset = import_dataset(client, campaign["id"], "Failed set")
        assert analyze(client, dataset["id"])["status"] == "failed"

        assert delete(client, dataset["id"]).status_code == 204
        db_session.expire_all()
        assert db_session.get(SurveyDataset, dataset["id"]) is None


class TestOwnedRecordsGo:
    def test_every_response_row_is_removed(self, client: TestClient, db_session: Session) -> None:
        campaign = make_campaign(client, title="Fictional Delete Responses Probe")
        dataset = import_dataset(
            client,
            campaign["id"],
            "With responses",
            rows=[(f"Synthetic response {index}", "Riders") for index in range(5)],
        )
        db_session.expire_all()
        assert count(db_session, SurveyResponse, dataset_id=uuid.UUID(dataset["id"])) == 5

        delete(client, dataset["id"])

        db_session.expire_all()
        assert count(db_session, SurveyResponse, dataset_id=uuid.UUID(dataset["id"])) == 0

    def test_model_results_and_human_corrections_go_with_their_rows(
        self, client: TestClient, db_session: Session
    ) -> None:
        """Labels, confidences, and corrections are columns on the response
        rows, so deleting the rows is what removes them. Asserted explicitly
        because a future schema change could move them into their own table."""
        campaign = make_campaign(client, title="Fictional Delete Results Probe")
        dataset = import_dataset(client, campaign["id"], "Analysed and corrected")
        analysed = analyze(client, dataset["id"])
        row = analysed["responses"][0]
        client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/{row['id']}/sentiment",
            json={"sentiment": "negative"},
        )

        db_session.expire_all()
        stored = db_session.get(SurveyResponse, row["id"])
        assert stored.model_sentiment is not None
        assert stored.model_confidence is not None
        assert stored.human_sentiment is not None

        delete(client, dataset["id"])

        db_session.expire_all()
        assert db_session.get(SurveyResponse, row["id"]) is None
        assert (
            db_session.scalar(
                select(func.count())
                .select_from(SurveyResponse)
                .where(SurveyResponse.human_sentiment.is_not(None))
                .where(SurveyResponse.dataset_id == uuid.UUID(dataset["id"]))
            )
            == 0
        )

    def test_analyzer_provenance_goes_with_the_dataset(
        self, client: TestClient, db_session: Session
    ) -> None:
        """Provider, model, and analysis version are columns on the dataset."""
        campaign = make_campaign(client, title="Fictional Delete Provenance Probe")
        dataset = import_dataset(client, campaign["id"], "Provenance set")
        analysed = analyze(client, dataset["id"])
        assert analysed["analyzer_provider"] == "fake"
        assert analysed["analysis_version"] == "v1"

        delete(client, dataset["id"])

        db_session.expire_all()
        assert db_session.get(SurveyDataset, dataset["id"]) is None


class TestUnrelatedRecordsStay:
    def test_the_parent_campaign_survives(self, client: TestClient, db_session: Session) -> None:
        campaign = make_campaign(client, title="Fictional Delete Campaign Survival Probe")
        dataset = import_dataset(client, campaign["id"], "Doomed set")

        delete(client, dataset["id"])

        db_session.expire_all()
        assert db_session.get(Campaign, campaign["id"]) is not None
        assert client.get(f"/api/v1/campaigns/{campaign['id']}").status_code == 200

    def test_sibling_datasets_are_untouched(self, client: TestClient, db_session: Session) -> None:
        campaign = make_campaign(client, title="Fictional Delete Sibling Probe")
        doomed = import_dataset(client, campaign["id"], "Doomed set")
        keeper = import_dataset(client, campaign["id"], "Keeper set")
        analyze(client, keeper["id"])
        keeper_rows = count(db_session, SurveyResponse, dataset_id=uuid.UUID(keeper["id"]))

        delete(client, doomed["id"])

        db_session.expire_all()
        assert db_session.get(SurveyDataset, keeper["id"]) is not None
        assert count(db_session, SurveyResponse, dataset_id=uuid.UUID(keeper["id"])) == keeper_rows
        listed = client.get(f"/api/v1/campaigns/{campaign['id']}/survey-datasets").json()
        assert [item["id"] for item in listed["items"]] == [keeper["id"]]
        assert client.get(f"/api/v1/survey-datasets/{keeper['id']}").status_code == 200

    def test_audience_segments_are_untouched(self, client: TestClient, db_session: Session) -> None:
        campaign = make_campaign(client, title="Fictional Delete Segment Probe")
        client.post(
            f"/api/v1/campaigns/{campaign['id']}/segments",
            json={
                "name": "Synthetic riders",
                "perspective": "Synthetic perspective for a deletion test.",
                "priorities": ["Predictable crossings"],
                "concerns": [],
                "information_needs": [],
            },
        )
        dataset = import_dataset(client, campaign["id"], "Doomed set")
        before = count(db_session, AudienceSegment, campaign_id=uuid.UUID(campaign["id"]))

        delete(client, dataset["id"])

        db_session.expire_all()
        assert count(db_session, AudienceSegment, campaign_id=uuid.UUID(campaign["id"])) == before
        assert before == 1

    def test_message_studio_records_are_untouched(
        self, client: TestClient, db_session: Session, fake_provider_env: None
    ) -> None:
        runs_before = db_session.scalar(select(func.count()).select_from(MessageRun)) or 0
        variants_before = db_session.scalar(select(func.count()).select_from(MessageVariant)) or 0

        campaign = make_campaign(client, title="Fictional Delete Studio Probe")
        dataset = import_dataset(client, campaign["id"], "Doomed set")
        delete(client, dataset["id"])

        db_session.expire_all()
        assert (db_session.scalar(select(func.count()).select_from(MessageRun)) or 0) == runs_before
        assert (
            db_session.scalar(select(func.count()).select_from(MessageVariant)) or 0
        ) == variants_before


class TestErrorCases:
    def test_an_unknown_dataset_is_404(self, client: TestClient) -> None:
        response = delete(client, str(uuid.uuid4()))
        assert response.status_code == 404
        assert response.json()["detail"] == "Survey dataset not found."

    def test_a_second_delete_is_404(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Delete Twice Probe")
        dataset = import_dataset(client, campaign["id"], "Doomed set")

        assert delete(client, dataset["id"]).status_code == 204
        assert delete(client, dataset["id"]).status_code == 404

    def test_a_malformed_identifier_is_a_validation_error(self, client: TestClient) -> None:
        response = client.delete("/api/v1/survey-datasets/not-a-uuid")
        assert response.status_code == 422
        # A validation failure, not a stack trace.
        assert "detail" in response.json()

    def test_deleting_while_analysis_runs_is_409(
        self, client: TestClient, db_session: Session
    ) -> None:
        campaign = make_campaign(client, title="Fictional Delete While Running Probe")
        dataset = import_dataset(client, campaign["id"], "Busy set")
        # Put the dataset in `running` the way the service does, then commit,
        # so the delete request sees the same state a concurrent analysis
        # would have left.
        stored = db_session.get(SurveyDataset, dataset["id"])
        stored.status = SurveyDatasetStatus.RUNNING
        db_session.commit()

        response = delete(client, dataset["id"])

        assert response.status_code == 409
        assert response.json()["detail"] == DELETE_WHILE_RUNNING_MESSAGE
        db_session.expire_all()
        assert db_session.get(SurveyDataset, dataset["id"]) is not None
        assert count(db_session, SurveyResponse, dataset_id=uuid.UUID(dataset["id"])) > 0

    def test_a_failure_mid_delete_leaves_everything_in_place(
        self, client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The dataset row and its responses go in one transaction with the
        activity event. If the event write fails, nothing may be left deleted."""
        campaign = make_campaign(client, title="Fictional Delete Rollback Probe")
        dataset = import_dataset(client, campaign["id"], "Rollback set")
        rows_before = count(db_session, SurveyResponse, dataset_id=uuid.UUID(dataset["id"]))

        def _explode(*args, **kwargs):
            raise RuntimeError("simulated failure after the delete, before the commit")

        monkeypatch.setattr("app.services.survey_datasets.record_event", _explode)

        with pytest.raises(RuntimeError):
            delete(client, dataset["id"])

        db_session.rollback()
        db_session.expire_all()
        assert db_session.get(SurveyDataset, dataset["id"]) is not None
        assert count(db_session, SurveyResponse, dataset_id=uuid.UUID(dataset["id"])) == rows_before


class TestActivityAndPrivacy:
    def test_one_deletion_event_is_recorded_against_the_campaign(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Delete Activity Probe")
        dataset = import_dataset(client, campaign["id"], "Audited set")

        delete(client, dataset["id"])

        events = client.get(
            "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 50}
        ).json()["items"]
        deletions = [e for e in events if e["event_type"] == "survey_dataset.deleted"]
        assert len(deletions) == 1
        assert deletions[0]["title"] == "Survey dataset deleted"
        assert "Audited set" in deletions[0]["description"]
        # The campaign still exists, so the event still links to it.
        assert deletions[0]["campaign_id"] == campaign["id"]

    def test_the_deletion_event_carries_counts_but_no_response_text(
        self, client: TestClient
    ) -> None:
        campaign = make_campaign(client, title="Fictional Delete Privacy Probe")
        dataset = import_dataset(client, campaign["id"], "Private set", rows=[(CANARY, "Riders")])
        analysed = analyze(client, dataset["id"])
        client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/"
            f"{analysed['responses'][0]['id']}/sentiment",
            json={"sentiment": "negative"},
        )

        delete(client, dataset["id"])

        events = client.get(
            "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 50}
        ).json()["items"]
        text = " ".join(f"{e['title']} {e['description']}" for e in events)
        assert CANARY not in text
        deletion = next(e for e in events if e["event_type"] == "survey_dataset.deleted")
        assert "1 response(s)" in deletion["description"]
        assert "1 human correction(s)" in deletion["description"]

    def test_deletion_logs_no_response_text(
        self, client: TestClient, caplog: pytest.LogCaptureFixture
    ) -> None:
        campaign = make_campaign(client, title="Fictional Delete Log Probe")
        dataset = import_dataset(client, campaign["id"], "Logged set", rows=[(CANARY, None)])

        with caplog.at_level(logging.DEBUG):
            response = delete(client, dataset["id"])

        assert response.status_code == 204
        assert CANARY not in caplog.text

    def test_earlier_events_for_the_deleted_dataset_remain(
        self, client: TestClient, db_session: Session
    ) -> None:
        """Activity is a one-way log. `entity_id` is a plain column, not a
        foreign key, so import and analysis events survive the dataset they
        describe — which is the point of an audit trail."""
        campaign = make_campaign(client, title="Fictional Delete Audit Trail Probe")
        dataset = import_dataset(client, campaign["id"], "Audited set")
        analyze(client, dataset["id"])

        delete(client, dataset["id"])

        db_session.expire_all()
        remaining = db_session.scalars(
            select(ActivityEvent).where(ActivityEvent.entity_id == uuid.UUID(dataset["id"]))
        ).all()
        types = {event.event_type for event in remaining}
        assert ActivityEventType.SURVEY_DATASET_IMPORTED in types
        assert ActivityEventType.SURVEY_ANALYSIS_SUCCEEDED in types
        assert ActivityEventType.SURVEY_DATASET_DELETED in types


class TestNoProviderIsInvoked:
    def test_deletion_never_touches_an_analyzer(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Deleting classified rows must not construct or call a classifier."""

        def _explode(*args, **kwargs):  # pragma: no cover - must not be reached
            raise AssertionError("deletion must not reach the analyzer factory")

        campaign = make_campaign(client, title="Fictional Delete No-Analyzer Probe")
        dataset = import_dataset(client, campaign["id"], "Doomed set")
        analyze(client, dataset["id"])

        monkeypatch.setattr("app.survey.factory.get_analyzer", _explode)
        assert delete(client, dataset["id"]).status_code == 204

    def test_deletion_creates_no_message_run(self, client: TestClient, db_session: Session) -> None:
        before = db_session.scalar(select(func.count()).select_from(MessageRun)) or 0
        campaign = make_campaign(client, title="Fictional Delete No-LLM Probe")
        dataset = import_dataset(client, campaign["id"], "Doomed set")

        delete(client, dataset["id"])

        db_session.expire_all()
        assert (db_session.scalar(select(func.count()).select_from(MessageRun)) or 0) == before
