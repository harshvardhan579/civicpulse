"""The analysis invariant, stated and enforced at the service level.

The database CHECK on `survey_datasets` proves a succeeded row carries
provenance and a finish time. It cannot reach across to `survey_responses`, so
the property that actually matters — **a dataset is `succeeded` only when every
one of its responses carries a normalised label and a valid confidence** — is
enforced by the analysis transaction. These tests are what hold it there.

The second property is just as important: an analyzer that misbehaves must
leave the dataset in a *terminal, retryable* state. A dataset stranded in
`running` is worse than one marked `failed`, because every later `/analyze`
answers 409 and there is no API path back.
"""

from __future__ import annotations

import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models.enums import SentimentLabel, SurveyDatasetStatus
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from app.survey.analyzer import SentimentPrediction
from app.survey.fake_analyzer import FakeSentimentAnalyzer
from tests.factories import survey_csv
from tests.test_survey_api import install_analyzer, make_campaign, upload  # noqa: F401

pytestmark = pytest.mark.usefixtures("fake_analyzer_env")

CANARY = "UPSTREAM-DETAIL-THAT-MUST-NOT-ESCAPE"


def import_dataset(client: TestClient, title: str, rows: int = 3) -> dict:
    campaign = make_campaign(client, title=title)
    raw = survey_csv([(f"Synthetic response number {i}", "Riders") for i in range(rows)])
    return upload(client, campaign["id"], raw).json()["dataset"]


def analyze(client: TestClient, dataset_id: str):
    return client.post(f"/api/v1/survey-datasets/{dataset_id}/analyze")


# --- misbehaving analyzers --------------------------------------------------


class RogueExceptionAnalyzer(FakeSentimentAnalyzer):
    """Raises something that is *not* an AnalyzerError.

    Reachable through the real adapter: a model revision emitting a
    non-numeric score would raise ValueError out of `float()`.
    """

    def classify(self, texts):
        raise ValueError(CANARY)


class TooManyPredictionsAnalyzer(FakeSentimentAnalyzer):
    def classify(self, texts):
        predictions = super().classify(texts)
        return predictions + predictions[:1]


class WrongTypeAnalyzer(FakeSentimentAnalyzer):
    """Right count, wrong element type."""

    def classify(self, texts):
        return [object() for _ in texts]


class NotAListAnalyzer(FakeSentimentAnalyzer):
    def classify(self, texts):
        return {"labels": ["positive"] * len(texts)}


class BadConfidenceAnalyzer(FakeSentimentAnalyzer):
    """Bypasses SentimentPrediction's own validation via object.__setattr__,
    standing in for any future analyzer that builds predictions differently."""

    def classify(self, texts):
        out = []
        for _ in texts:
            prediction = SentimentPrediction(SentimentLabel.POSITIVE, 0.9)
            object.__setattr__(prediction, "confidence", 4.2)
            out.append(prediction)
        return out


class BadLabelAnalyzer(FakeSentimentAnalyzer):
    def classify(self, texts):
        out = []
        for _ in texts:
            prediction = SentimentPrediction(SentimentLabel.POSITIVE, 0.9)
            object.__setattr__(prediction, "label", "positive")  # a str, not the enum
            out.append(prediction)
        return out


class TestSucceededImpliesEveryResponseLabelled:
    def test_success_labels_every_row_with_a_valid_confidence(
        self, client: TestClient, db_session
    ) -> None:
        dataset = import_dataset(client, "Fictional Invariant Success Probe", rows=5)
        body = analyze(client, dataset["id"]).json()

        assert body["status"] == "succeeded"
        rows = db_session.scalars(
            select(SurveyResponse).where(SurveyResponse.dataset_id == dataset["id"])
        ).all()
        assert len(rows) == 5
        for row in rows:
            assert isinstance(row.model_sentiment, SentimentLabel)
            assert row.model_confidence is not None
            assert 0.0 <= float(row.model_confidence) <= 1.0

    def test_a_succeeded_dataset_never_reports_an_unlabelled_response(
        self, client: TestClient
    ) -> None:
        """The read side of the same invariant: `unlabelled` must be 0 whenever
        the dataset says it succeeded, because the detail view is what a
        reviewer trusts."""
        dataset = import_dataset(client, "Fictional Invariant Read Probe", rows=4)
        body = analyze(client, dataset["id"]).json()

        assert body["status"] == "succeeded"
        assert body["model_distribution"]["unlabelled"] == 0
        assert body["effective_distribution"]["unlabelled"] == 0
        assert all(row["model_sentiment"] is not None for row in body["responses"])
        counted = sum(
            body["model_distribution"][label] for label in ("positive", "neutral", "negative")
        )
        assert counted == body["total_responses"] == 4


@pytest.mark.parametrize(
    ("analyzer_class", "label"),
    [
        (TooManyPredictionsAnalyzer, "too many predictions"),
        (WrongTypeAnalyzer, "wrong element type"),
        (NotAListAnalyzer, "not a list"),
        (BadConfidenceAnalyzer, "confidence outside 0..1"),
        (BadLabelAnalyzer, "label that is not a SentimentLabel"),
    ],
)
class TestMalformedOutputFailsSafely:
    def test_the_dataset_ends_failed_with_no_labels(
        self,
        client: TestClient,
        install_analyzer,
        analyzer_class,
        label,  # noqa: F811
    ) -> None:
        install_analyzer(analyzer_class())
        dataset = import_dataset(client, f"Fictional Invariant Probe: {label}")

        body = analyze(client, dataset["id"]).json()

        assert body["status"] == "failed", label
        assert body["error_code"] == "analyzer_invalid_output", label
        assert all(row["model_sentiment"] is None for row in body["responses"]), label
        assert all(row["model_confidence"] is None for row in body["responses"]), label
        assert body["model_distribution"]["unlabelled"] == body["total_responses"], label

    def test_the_dataset_is_still_retryable(
        self,
        client: TestClient,
        install_analyzer,
        analyzer_class,
        label,  # noqa: F811
    ) -> None:
        """A failed dataset must not be stranded: the next /analyze must run,
        not answer 409."""
        install_analyzer(analyzer_class())
        dataset = import_dataset(client, f"Fictional Invariant Retry Probe: {label}")
        analyze(client, dataset["id"])

        install_analyzer(FakeSentimentAnalyzer())
        retried = analyze(client, dataset["id"])

        assert retried.status_code == 200, label
        assert retried.json()["status"] == "succeeded", label
        assert all(row["model_sentiment"] for row in retried.json()["responses"]), label


class TestUnexpectedExceptionsAreContained:
    def test_a_non_analyzer_error_does_not_strand_the_dataset(
        self,
        client: TestClient,
        install_analyzer,  # noqa: F811
    ) -> None:
        """The defect this test exists for: before the fix the exception
        escaped, the row kept `running`, and every later /analyze answered
        409 — permanently unanalysable with no way back through the API."""
        install_analyzer(RogueExceptionAnalyzer())
        dataset = import_dataset(client, "Fictional Invariant Rogue Exception Probe")

        body = analyze(client, dataset["id"]).json()

        assert body["status"] == "failed"
        assert body["error_code"] == "analyzer_inference_failed"
        assert all(row["model_sentiment"] is None for row in body["responses"])

    def test_and_the_dataset_can_then_be_analysed(
        self,
        client: TestClient,
        install_analyzer,  # noqa: F811
    ) -> None:
        install_analyzer(RogueExceptionAnalyzer())
        dataset = import_dataset(client, "Fictional Invariant Rogue Recovery Probe")
        analyze(client, dataset["id"])

        install_analyzer(FakeSentimentAnalyzer())
        retried = analyze(client, dataset["id"])

        assert retried.status_code == 200
        assert retried.json()["status"] == "succeeded"

    def test_no_dataset_is_left_running_after_a_failure(
        self,
        client: TestClient,
        install_analyzer,
        db_session,  # noqa: F811
    ) -> None:
        install_analyzer(RogueExceptionAnalyzer())
        dataset = import_dataset(client, "Fictional Invariant Terminal State Probe")
        analyze(client, dataset["id"])

        db_session.expire_all()
        stored = db_session.get(SurveyDataset, dataset["id"])
        assert stored.status is SurveyDatasetStatus.FAILED
        assert stored.finished_at is not None

    def test_the_upstream_message_never_escapes(
        self,
        client: TestClient,
        install_analyzer,
        caplog: pytest.LogCaptureFixture,  # noqa: F811
    ) -> None:
        install_analyzer(RogueExceptionAnalyzer())
        dataset = import_dataset(client, "Fictional Invariant Leak Probe")

        with caplog.at_level(logging.DEBUG):
            response = analyze(client, dataset["id"])

        assert CANARY not in response.text
        assert CANARY not in caplog.text
        # The class name, and nothing more.
        assert "ValueError" in caplog.text


class TestCorrectionsNeverTouchModelOutput:
    def _analysed(self, client: TestClient, title: str) -> dict:
        dataset = import_dataset(client, title, rows=3)
        return analyze(client, dataset["id"]).json()

    def test_correcting_every_row_leaves_every_model_label_intact(
        self, client: TestClient, db_session
    ) -> None:
        body = self._analysed(client, "Fictional Invariant Correction Sweep")
        before = {
            row["id"]: (row["model_sentiment"], row["model_confidence"])
            for row in body["responses"]
        }

        for row in body["responses"]:
            other = next(
                label
                for label in ("positive", "neutral", "negative")
                if label != row["model_sentiment"]
            )
            client.put(
                f"/api/v1/survey-datasets/{body['id']}/responses/{row['id']}/sentiment",
                json={"sentiment": other},
            )

        after = client.get(f"/api/v1/survey-datasets/{body['id']}").json()
        for row in after["responses"]:
            assert (row["model_sentiment"], row["model_confidence"]) == before[row["id"]]
        assert after["corrected_count"] == 3
        assert after["model_distribution"] == body["model_distribution"]

    def test_clearing_every_correction_restores_the_model_distribution(
        self, client: TestClient
    ) -> None:
        body = self._analysed(client, "Fictional Invariant Clear Sweep")
        for row in body["responses"]:
            other = next(
                label
                for label in ("positive", "neutral", "negative")
                if label != row["model_sentiment"]
            )
            client.put(
                f"/api/v1/survey-datasets/{body['id']}/responses/{row['id']}/sentiment",
                json={"sentiment": other},
            )
        for row in body["responses"]:
            client.delete(f"/api/v1/survey-datasets/{body['id']}/responses/{row['id']}/sentiment")

        after = client.get(f"/api/v1/survey-datasets/{body['id']}").json()
        assert after["corrected_count"] == 0
        assert after["effective_distribution"] == after["model_distribution"]
        assert after["model_distribution"] == body["model_distribution"]

    def test_a_correction_cannot_null_a_model_label(self, client: TestClient) -> None:
        """There is no request shape that clears the model's own answer."""
        body = self._analysed(client, "Fictional Invariant Null Probe")
        row = body["responses"][0]

        rejected = client.put(
            f"/api/v1/survey-datasets/{body['id']}/responses/{row['id']}/sentiment",
            json={"sentiment": None},
        )
        assert rejected.status_code == 422

        unchanged = client.get(f"/api/v1/survey-datasets/{body['id']}").json()["responses"]
        current = next(r for r in unchanged if r["id"] == row["id"])
        assert current["model_sentiment"] == row["model_sentiment"]
        assert current["model_confidence"] == row["model_confidence"]
