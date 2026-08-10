"""Privacy, logging, activity, and isolation guarantees for Survey Intelligence.

The single most important property of this feature is that survey-response text
stays in the `survey_responses` table and the API responses that deliberately
return it — never in an activity description, never in a log line, and never in
a request to a hosted model.
"""

from __future__ import annotations

import logging
import uuid

import pytest
from fastapi.testclient import TestClient

from app.models import Base
from app.models.survey_dataset import SurveyDataset
from app.models.survey_response import SurveyResponse
from tests.factories import survey_csv
from tests.test_survey_api import import_and_analyze, make_campaign, upload

pytestmark = pytest.mark.usefixtures("fake_analyzer_env")

# A distinctive string that would be unmistakable if it leaked anywhere.
CANARY = "SYNTHETIC-CANARY-RESPONSE-TEXT-DO-NOT-LEAK"


class TestActivityNeverCarriesResponseText:
    def test_import_analysis_and_correction_descriptions_are_content_free(
        self, client: TestClient
    ) -> None:
        campaign = make_campaign(client, title="Fictional Survey Privacy Probe")
        raw = survey_csv([(CANARY, "Riders"), ("frustrated by delays", "Parents")])
        dataset = upload(client, campaign["id"], raw).json()["dataset"]
        analyzed = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()
        client.put(
            f"/api/v1/survey-datasets/{dataset['id']}/responses/"
            f"{analyzed['responses'][0]['id']}/sentiment",
            json={"sentiment": "negative"},
        )

        events = client.get(
            "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 100}
        ).json()["items"]
        text = " ".join(f"{e['title']} {e['description']}" for e in events)

        assert CANARY not in text
        assert "frustrated by delays" not in text
        # The events themselves must exist, with counts and the dataset name.
        types = {e["event_type"] for e in events}
        assert "survey_dataset.imported" in types
        assert "survey_dataset.analysis_succeeded" in types
        assert "survey_response.corrected" in types

    def test_failed_analysis_description_is_content_free(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from app.survey.fake_analyzer import FakeSentimentAnalyzer

        monkeypatch.setattr(
            "app.survey.factory.get_analyzer",
            lambda settings=None: FakeSentimentAnalyzer(fail_on_classify=True),
        )
        campaign = make_campaign(client, title="Fictional Survey Failure Privacy Probe")
        dataset = upload(client, campaign["id"], survey_csv([(CANARY, None)])).json()["dataset"]
        client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze")

        events = client.get(
            "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 100}
        ).json()["items"]
        assert CANARY not in " ".join(e["description"] for e in events)
        assert any(e["event_type"] == "survey_dataset.analysis_failed" for e in events)


class TestResponseTextNeverReachesLogs:
    def test_a_full_import_analyse_correct_cycle_logs_no_response_text(
        self, client: TestClient, caplog: pytest.LogCaptureFixture
    ) -> None:
        with caplog.at_level(logging.DEBUG):
            campaign = make_campaign(client, title="Fictional Survey Log Probe")
            dataset = upload(client, campaign["id"], survey_csv([(CANARY, None)])).json()["dataset"]
            analyzed = client.post(f"/api/v1/survey-datasets/{dataset['id']}/analyze").json()
            client.put(
                f"/api/v1/survey-datasets/{dataset['id']}/responses/"
                f"{analyzed['responses'][0]['id']}/sentiment",
                json={"sentiment": "positive"},
            )

        assert CANARY not in caplog.text

    def test_a_rejected_import_logs_no_response_text(
        self, client: TestClient, caplog: pytest.LogCaptureFixture
    ) -> None:
        campaign = make_campaign(client, title="Fictional Survey Reject Log Probe")
        # Valid response followed by a blank one, so the parser raises while
        # holding the canary in memory.
        raw = f'response\n"{CANARY}"\n"   "\n'.encode()

        with caplog.at_level(logging.DEBUG):
            response = upload(client, campaign["id"], raw)

        assert response.status_code == 422
        assert CANARY not in caplog.text
        assert CANARY not in response.text


class TestSchemaPrivacyGuards:
    PROHIBITED_TOKENS = frozenset(
        {
            "email",
            "phone",
            "address",
            "postcode",
            "postal",
            "zip",
            "voter",
            "party",
            "affiliation",
            "ethnicity",
            "race",
            "religion",
            "gender",
            "age",
            "dob",
            "birth",
            "income",
            "ip",
            "agent",
            "device",
            "cookie",
            "fingerprint",
            "session",
            "respondent",
            "recipient",
            "contact",
            "key",
            "authorization",
            "bearer",
            "token",
            "secret",
            "password",
            "latitude",
            "longitude",
            "geo",
            "name",
        }
    )

    @pytest.mark.parametrize("table_name", ["survey_datasets", "survey_responses"])
    def test_no_survey_column_suggests_personal_data(self, table_name: str) -> None:
        """Matched on underscore-separated tokens, not substrings.

        `segment_label` and `source_filename` are legitimate; a substring match
        would flag them for containing "age" and "name".
        """
        table = Base.metadata.tables[table_name]
        offenders = sorted(
            column.name
            for column in table.columns
            if set(column.name.lower().split("_")) & self.PROHIBITED_TOKENS
        )
        # `name` on the dataset is the user-facing dataset title, not a person.
        allowed = {"name"} if table_name == "survey_datasets" else set()
        assert set(offenders) <= allowed, f"{table_name} exposes: {offenders}"

    def test_the_guard_can_actually_fail(self) -> None:
        for candidate in ("respondent_email", "voter_id", "party_affiliation", "ip_address"):
            assert set(candidate.split("_")) & self.PROHIBITED_TOKENS, candidate

    def test_no_survey_model_records_a_respondent_identity(self) -> None:
        """A response belongs to a dataset, never to a person.

        There is no respondent table, no respondent id, and no per-respondent
        linkage — not even a pseudonymous one, which would still permit
        cross-dataset linking.
        """
        for model in (SurveyDataset, SurveyResponse):
            names = {column.name for column in model.__table__.columns}
            assert not any(
                candidate in names
                for candidate in (
                    "respondent_id",
                    "respondent_hash",
                    "external_id",
                    "submitted_by",
                    "ip_address",
                    "session_id",
                )
            )


class TestSurveyAnalysisNeverUsesOpenAI:
    def test_the_analyzer_factory_cannot_return_an_openai_provider(self) -> None:
        """Survey analysis has no hosted-model path at all.

        The analyzer enum has three values and none is OpenAI, so no
        configuration — accidental or deliberate — routes survey text to a
        paid API.
        """
        from app.core.config import SurveyAnalyzerProvider

        assert {p.value for p in SurveyAnalyzerProvider} == {"disabled", "fake", "huggingface"}

    def test_no_survey_module_imports_the_message_studio_provider(self) -> None:
        """A structural check: the survey package must not reach the LLM path."""
        import pathlib

        survey_dir = pathlib.Path(__file__).resolve().parents[1] / "app" / "survey"
        for path in survey_dir.glob("*.py"):
            source = path.read_text()
            assert "langchain" not in source.lower(), path.name
            assert "openai" not in source.lower() or "never used for survey" in source, path.name

    def test_analysing_a_dataset_makes_no_message_run(
        self,
        client: TestClient,
        db_session: Session,  # noqa: F821
    ) -> None:
        from sqlalchemy import select as sa_select

        from app.models.message_run import MessageRun

        before = len(db_session.scalars(sa_select(MessageRun)).all())
        import_and_analyze(client, "Fictional Survey No-LLM Probe")
        db_session.expire_all()
        assert len(db_session.scalars(sa_select(MessageRun)).all()) == before


class TestMessageStudioUnaffected:
    def test_message_studio_config_still_reports_its_own_provider(
        self, client: TestClient, fake_provider_env: None
    ) -> None:
        """Phase 2 behaviour is untouched by Phase 3's analyzer settings."""
        body = client.get("/api/v1/message-studio/config").json()
        assert body["provider"] == "fake"
        assert body["max_provider_calls_per_run"] == 3

    def test_the_two_config_endpoints_are_independent(
        self, client: TestClient, disabled_analyzer_env: None, fake_provider_env: None
    ) -> None:
        survey = client.get("/api/v1/survey/config").json()
        studio = client.get("/api/v1/message-studio/config").json()
        assert survey["configured"] is False
        assert studio["configured"] is True


class TestDatasetDetailShape:
    def test_detail_returns_provenance_aggregates_and_rows(self, client: TestClient) -> None:
        dataset = import_and_analyze(client, "Fictional Survey Shape Probe")["dataset"]
        for field in (
            "status",
            "analyzer_provider",
            "analyzer_model",
            "analysis_version",
            "model_distribution",
            "effective_distribution",
            "total_responses",
            "corrected_count",
            "average_model_confidence",
            "responses",
        ):
            assert field in dataset, field
        assert uuid.UUID(dataset["id"])
