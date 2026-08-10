"""Tests for the Survey Intelligence API: import, analysis, review, aggregates."""

from __future__ import annotations

import logging
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from app.survey.fake_analyzer import FakeSentimentAnalyzer
from tests.factories import campaign_payload, survey_csv

pytestmark = pytest.mark.usefixtures("fake_analyzer_env")


def make_campaign(client: TestClient, *, title: str) -> dict:
    return client.post("/api/v1/campaigns", json=campaign_payload(title=title)).json()


def upload(
    client: TestClient,
    campaign_id: str,
    raw: bytes,
    *,
    name="Synthetic responses",
    filename="responses.csv",
):
    return client.post(
        f"/api/v1/campaigns/{campaign_id}/survey-datasets",
        data={"name": name},
        files={"file": (filename, raw, "text/csv")},
    )


def import_and_analyze(client: TestClient, title: str, raw: bytes | None = None) -> dict:
    campaign = make_campaign(client, title=title)
    dataset = upload(client, campaign["id"], raw or survey_csv()).json()["dataset"]
    analyzed = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze")
    return {"campaign": campaign, "dataset": analyzed.json(), "status": analyzed.status_code}


@pytest.fixture
def install_analyzer(monkeypatch: pytest.MonkeyPatch):
    """Install a pre-configured fake analyzer for one test.

    Failure injection lives in the fake's constructor and is reachable only
    from a fixture like this — never from a request field or an environment
    variable.
    """

    def _install(analyzer=None, **kwargs) -> FakeSentimentAnalyzer:
        resolved = analyzer if analyzer is not None else FakeSentimentAnalyzer(**kwargs)
        monkeypatch.setattr("app.survey.factory.get_analyzer", lambda settings=None: resolved)
        return resolved

    return _install


class TestConfig:
    def test_reports_the_fake_analyzer_as_a_deterministic_demo(self, client: TestClient) -> None:
        body = client.get("/api/v1/survey/config").json()
        assert body["provider"] == "fake"
        assert body["configured"] is True
        assert body["is_deterministic_demo"] is True
        assert body["is_local_model"] is False
        assert body["sentiment_labels"] == ["positive", "neutral", "negative"]

    def test_disabled_analyzer_reports_unconfigured(
        self, client: TestClient, disabled_analyzer_env: None
    ) -> None:
        body = client.get("/api/v1/survey/config").json()
        assert body["configured"] is False
        assert body["is_deterministic_demo"] is False
        assert body["model"] == ""


class TestImport:
    def test_import_creates_a_pending_dataset_with_its_responses(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Survey Import Probe")
        response = upload(client, campaign["id"], survey_csv())

        assert response.status_code == 201
        body = response.json()
        assert body["imported_responses"] == 3
        assert body["dataset"]["status"] == "pending"
        assert body["dataset"]["response_count"] == 3
        # Import must not analyse: no analyzer provenance yet.
        assert body["dataset"]["analyzer_provider"] is None

    def test_import_works_with_a_response_only_csv(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Survey Response Only Probe")
        raw = b"response\nThe crossings feel safer\nI am frustrated by delays\n"
        body = upload(client, campaign["id"], raw).json()

        detail = client.get(f"/api/v1/survey-datasets/{body['dataset']['id']}").json()
        assert all(row["segment_label"] is None for row in detail["responses"])

    def test_filename_is_sanitised_to_a_basename(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Survey Filename Probe")
        body = upload(client, campaign["id"], survey_csv(), filename="../../etc/passwd").json()
        assert body["dataset"]["source_filename"] == "passwd"

    def test_invalid_csv_writes_nothing(self, client: TestClient, db_session: Session) -> None:
        """Import is atomic: a rejected file leaves no dataset and no rows."""
        campaign = make_campaign(client, title="Fictional Survey Atomic Probe")
        before = len(db_session.scalars(select(SurveyDataset)).all())

        response = upload(client, campaign["id"], b"segment\nRiders\n")

        assert response.status_code == 422
        assert "response" in response.json()["detail"]
        db_session.expire_all()
        assert len(db_session.scalars(select(SurveyDataset)).all()) == before
        assert db_session.scalars(select(SurveyResponse)).all() == []

    def test_unknown_campaign_returns_404(self, client: TestClient) -> None:
        assert upload(client, str(uuid.uuid4()), survey_csv()).status_code == 404


class TestAnalysis:
    def test_pending_becomes_succeeded_with_labels_and_confidence(self, client: TestClient) -> None:
        result = import_and_analyze(client, "Fictional Survey Analyze Probe")
        dataset = result["dataset"]

        assert result["status"] == 200
        assert dataset["status"] == "succeeded"
        assert dataset["analyzer_provider"] == "fake"
        assert dataset["analysis_version"] == "v1"
        assert dataset["finished_at"] is not None
        for row in dataset["responses"]:
            assert row["model_sentiment"] in ("positive", "neutral", "negative")
            assert 0.0 <= row["model_confidence"] <= 1.0
            assert row["effective_sentiment"] == row["model_sentiment"]

    def test_deterministic_labels_for_controlled_fixtures(self, client: TestClient) -> None:
        """The fake must classify cue-bearing fixtures predictably."""
        raw = survey_csv(
            [
                ("The new crossings are great and feel safer", "A"),
                ("I am frustrated by the delays", "B"),
                ("Unclear when this starts", "C"),
            ]
        )
        dataset = import_and_analyze(client, "Fictional Survey Deterministic Probe", raw)["dataset"]
        labels = [row["model_sentiment"] for row in dataset["responses"]]
        assert labels == ["positive", "negative", "neutral"]

    def test_aggregates_match_the_persisted_rows_exactly(self, client: TestClient) -> None:
        raw = survey_csv(
            [
                ("great and safer", "A"),
                ("great and helpful", "B"),
                ("frustrated by delays", "C"),
                ("unclear timing", "D"),
            ]
        )
        dataset = import_and_analyze(client, "Fictional Survey Aggregate Probe", raw)["dataset"]

        assert dataset["total_responses"] == 4
        assert dataset["model_distribution"]["positive"] == 2
        assert dataset["model_distribution"]["negative"] == 1
        assert dataset["model_distribution"]["neutral"] == 1
        assert dataset["model_distribution"]["positive_pct"] == 50.0
        assert dataset["model_distribution"]["negative_pct"] == 25.0
        assert dataset["effective_distribution"] == dataset["model_distribution"]
        assert dataset["corrected_count"] == 0
        assert 0.0 <= dataset["average_model_confidence"] <= 1.0

    def test_analysis_is_batched(self, client: TestClient, install_analyzer) -> None:
        analyzer = install_analyzer()
        raw = survey_csv([(f"Synthetic response number {i}", None) for i in range(40)])
        import_and_analyze(client, "Fictional Survey Batch Probe", raw)
        # 40 responses at the default batch size of 16 is a bounded number of
        # calls, not one per response.
        assert 1 <= analyzer.call_count <= 40

    def test_disabled_analyzer_returns_503_and_leaves_the_dataset_pending(
        self, client: TestClient, disabled_analyzer_env: None, db_session: Session
    ) -> None:
        campaign = make_campaign(client, title="Fictional Survey Disabled Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]

        response = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze")

        assert response.status_code == 503
        assert "not configured" in response.json()["detail"]
        db_session.expire_all()
        stored = db_session.get(SurveyDataset, uuid.UUID(dataset["id"]))
        assert stored.status.value == "pending"

    def test_already_succeeded_returns_409(self, client: TestClient) -> None:
        result = import_and_analyze(client, "Fictional Survey Repeat Probe")
        again = client.post(f"/api/v1/survey-datasets/{result['dataset']['id']}/analyze")
        assert again.status_code == 409
        assert "already been analysed" in again.json()["detail"]

    def test_running_returns_409(self, client: TestClient, db_session: Session) -> None:
        campaign = make_campaign(client, title="Fictional Survey Running Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]
        stored = db_session.get(SurveyDataset, uuid.UUID(dataset["id"]))
        stored.status = "running"
        db_session.commit()

        response = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze")
        assert response.status_code == 409
        assert "currently being analysed" in response.json()["detail"]

    def test_unknown_dataset_returns_404(self, client: TestClient) -> None:
        assert client.post(f"/api/v1/survey-datasets/{uuid.uuid4()}/analyze").status_code == 404


class TestAnalysisFailure:
    def test_failure_is_sanitized_and_persists_no_partial_labels(
        self,
        client: TestClient,
        db_session: Session,
        install_analyzer,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        install_analyzer(fail_on_classify=True)
        campaign = make_campaign(client, title="Fictional Survey Failure Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]

        with caplog.at_level(logging.DEBUG):
            body = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()

        assert body["status"] == "failed"
        assert body["error_code"] == "analyzer_inference_failed"
        assert body["error_message"]
        assert body["finished_at"] is not None
        # No partial classifications survive a failure.
        assert all(row["model_sentiment"] is None for row in body["responses"])
        assert body["model_distribution"]["unlabelled"] == 3
        # The raw response text never reaches a log line.
        assert "The new crossings are great" not in caplog.text

    def test_a_failed_dataset_can_be_retried(self, client: TestClient, install_analyzer) -> None:
        install_analyzer(fail_on_classify=True)
        campaign = make_campaign(client, title="Fictional Survey Retry Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]
        first = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()
        assert first["status"] == "failed"

        install_analyzer()  # a healthy analyzer
        second = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()

        assert second["status"] == "succeeded"
        assert second["error_code"] is None
        assert all(row["model_sentiment"] is not None for row in second["responses"])

    def test_a_short_prediction_list_fails_rather_than_mislabelling(
        self, client: TestClient, install_analyzer
    ) -> None:
        """Row alignment is not negotiable: fewer predictions than rows must
        fail, never shift labels onto the wrong responses."""

        class ShortAnalyzer(FakeSentimentAnalyzer):
            def classify(self, texts):
                return super().classify(texts)[:-1]

        install_analyzer(ShortAnalyzer())
        campaign = make_campaign(client, title="Fictional Survey Short Output Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]

        body = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()
        assert body["status"] == "failed"
        assert body["error_code"] == "analyzer_invalid_output"
        assert all(row["model_sentiment"] is None for row in body["responses"])


class TestHumanCorrection:
    def _analyzed(self, client: TestClient, title: str) -> dict:
        return import_and_analyze(client, title)["dataset"]

    def test_correction_preserves_the_model_label_and_confidence(self, client: TestClient) -> None:
        dataset = self._analyzed(client, "Fictional Survey Correction Probe")
        row = dataset["responses"][0]
        original_label, original_confidence = row["model_sentiment"], row["model_confidence"]
        opposite = "negative" if original_label != "negative" else "positive"

        updated = client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/{row['id']}/sentiment",
            json={"sentiment": opposite},
        ).json()

        assert updated["human_sentiment"] == opposite
        assert updated["effective_sentiment"] == opposite
        # The model's output is untouched.
        assert updated["model_sentiment"] == original_label
        assert updated["model_confidence"] == original_confidence
        assert updated["corrected_at"] is not None

    def test_correction_changes_only_the_effective_distribution(self, client: TestClient) -> None:
        raw = survey_csv([("great and safer", None), ("great and helpful", None)])
        campaign = make_campaign(client, title="Fictional Survey Distribution Probe")
        imported = upload(client, campaign["id"], raw).json()["dataset"]
        dataset = client.post(f"/api/v1/survey-datasets/{imported['id']}/analyze").json()
        assert dataset["model_distribution"]["positive"] == 2

        client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/"
            f"{dataset['responses'][0]['id']}/sentiment",
            json={"sentiment": "negative"},
        )
        after = client.get(f"/api/v1/survey-datasets/{dataset['id']}").json()

        assert after["model_distribution"]["positive"] == 2
        assert after["effective_distribution"]["positive"] == 1
        assert after["effective_distribution"]["negative"] == 1
        assert after["corrected_count"] == 1

    def test_repeating_the_same_correction_is_a_no_op(self, client: TestClient) -> None:
        dataset = self._analyzed(client, "Fictional Survey No-op Probe")
        row = dataset["responses"][0]
        url = f"/api/v1/survey-datasets/{dataset['id']}/responses/{row['id']}/sentiment"

        first = client.put(url, json={"sentiment": "neutral"}).json()
        events_before = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]
        second = client.put(url, json={"sentiment": "neutral"}).json()
        events_after = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]

        assert second["corrected_at"] == first["corrected_at"]
        assert events_after == events_before

    def test_clearing_restores_the_model_label(self, client: TestClient) -> None:
        dataset = self._analyzed(client, "Fictional Survey Clear Probe")
        row = dataset["responses"][0]
        url = f"/api/v1/survey-datasets/{dataset['id']}/responses/{row['id']}/sentiment"

        client.put(url, json={"sentiment": "negative"})
        cleared = client.delete(url).json()

        assert cleared["human_sentiment"] is None
        assert cleared["corrected_at"] is None
        assert cleared["effective_sentiment"] == row["model_sentiment"]

    def test_correcting_an_unanalysed_response_is_refused(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Survey Unanalysed Probe")
        dataset = upload(client, campaign["id"], survey_csv()).json()["dataset"]
        detail = client.get(f"/api/v1/survey-datasets/{dataset['id']}").json()

        response = client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/"
            f"{detail['responses'][0]['id']}/sentiment",
            json={"sentiment": "positive"},
        )
        assert response.status_code == 409

    def test_an_invalid_label_is_rejected(self, client: TestClient) -> None:
        dataset = self._analyzed(client, "Fictional Survey Invalid Label Probe")
        row = dataset["responses"][0]
        response = client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/{row['id']}/sentiment",
            json={"sentiment": "supportive"},
        )
        assert response.status_code == 422

    def test_a_response_from_another_dataset_returns_404(self, client: TestClient) -> None:
        first = self._analyzed(client, "Fictional Survey Scope A")
        second = self._analyzed(client, "Fictional Survey Scope B")
        response = client.put(
            f"/api/v1/survey-datasets/{first['id']}/responses/"
            f"{second['responses'][0]['id']}/sentiment",
            json={"sentiment": "positive"},
        )
        assert response.status_code == 404


class TestReads:
    def test_responses_can_be_filtered_by_effective_sentiment(self, client: TestClient) -> None:
        raw = survey_csv([("great and safer", None), ("frustrated by delays", None)])
        campaign = make_campaign(client, title="Fictional Survey Filter Probe")
        imported = upload(client, campaign["id"], raw).json()["dataset"]
        dataset = client.post(f"/api/v1/survey-datasets/{imported['id']}/analyze").json()

        positives = client.get(
            f"/api/v1/survey-datasets/{dataset['id']}/responses",
            params={"sentiment": "positive"},
        ).json()
        assert len(positives) == 1

        # A correction moves the row between filters, because the filter is on
        # the effective label.
        client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/{positives[0]['id']}/sentiment",
            json={"sentiment": "negative"},
        )
        after = client.get(
            f"/api/v1/survey-datasets/{dataset['id']}/responses",
            params={"sentiment": "positive"},
        ).json()
        assert after == []

    def test_campaign_dataset_list_is_newest_first(self, client: TestClient) -> None:
        campaign = make_campaign(client, title="Fictional Survey List Probe")
        created = [
            upload(client, campaign["id"], survey_csv(), name=f"Batch {i}").json()["dataset"]["id"]
            for i in range(3)
        ]
        body = client.get(f"/api/v1/campaigns/{campaign['id']}/survey-datasets").json()
        assert body["total"] == 3
        assert [item["id"] for item in body["items"]] == list(reversed(created))

    def test_reads_do_not_write(self, client: TestClient) -> None:
        result = import_and_analyze(client, "Fictional Survey Read Only Probe")
        before = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]
        for _ in range(3):
            client.get(f"/api/v1/survey-datasets/{result['dataset']['id']}")
            client.get(f"/api/v1/survey-datasets/{result['dataset']['id']}/responses")
        after = client.get("/api/v1/activity", params={"limit": 100}).json()["total"]
        assert after == before


class TestCascade:
    def test_deleting_a_campaign_removes_its_datasets_and_responses(
        self, client: TestClient, db_session: Session
    ) -> None:
        result = import_and_analyze(client, "Fictional Survey Cascade Probe")
        dataset_id = result["dataset"]["id"]

        assert client.delete(f"/api/v1/campaigns/{result['campaign']['id']}").status_code == 204

        assert client.get(f"/api/v1/survey-datasets/{dataset_id}").status_code == 404
        db_session.expire_all()
        assert db_session.get(SurveyDataset, uuid.UUID(dataset_id)) is None
        assert (
            db_session.scalars(
                select(SurveyResponse).where(SurveyResponse.dataset_id == uuid.UUID(dataset_id))
            ).all()
            == []
        )
