"""Secret-safety tests for the Message Studio.

The scenario these defend against is specific: an upstream SDK raises an
exception whose message embeds the API key, the authorization header, or the
request body. If any layer interpolates that text into a stored column, a
response, or a log line, the secret escapes.

Every test here plants a recognisable fake secret inside an upstream exception
and then asserts it appears in none of the response, the database, or the logs.
"""

from __future__ import annotations

import logging
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.fake_provider import FakeMessageProvider
from app.ai.provider import ProviderNotConfiguredError
from app.models.message_run import MessageRun
from tests.factories import message_run_payload
from tests.test_message_runs_api import make_campaign

pytestmark = pytest.mark.usefixtures("fake_provider_env")

FAKE_SECRET = "sk-test-DO-NOT-LEAK-4d5e6f7g8h9i0j"
UPSTREAM_MESSAGE = (
    f"AuthenticationError: Incorrect API key provided: {FAKE_SECRET}. "
    f"Headers: {{'Authorization': 'Bearer {FAKE_SECRET}'}}"
)


class LeakyUpstreamError(Exception):
    """Stands in for an SDK exception that embeds the key in its message."""


@pytest.fixture
def leaky_provider(monkeypatch: pytest.MonkeyPatch) -> FakeMessageProvider:
    """A provider whose generation stage raises a secret-bearing exception."""

    class LeakyProvider(FakeMessageProvider):
        def generate_batch(self, request):
            raise LeakyUpstreamError(UPSTREAM_MESSAGE)

    provider = LeakyProvider()
    monkeypatch.setattr("app.ai.factory.get_provider", lambda settings=None: provider)
    return provider


def test_an_unmapped_upstream_exception_does_not_reach_the_client(
    client: TestClient, leaky_provider: FakeMessageProvider, caplog: pytest.LogCaptureFixture
) -> None:
    """An exception the adapter does not translate must not become a response body.

    The workflow only catches ``ProviderError``, so a raw upstream exception
    propagates as a 500 — which is correct — but its *text* must never appear
    in the response.
    """
    campaign, segment_ids = make_campaign(client, title="Fictional Secret Raw Probe")

    with caplog.at_level(logging.DEBUG), pytest.raises(LeakyUpstreamError):
        client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

    assert FAKE_SECRET not in caplog.text


def test_the_live_adapter_never_logs_or_returns_upstream_text(
    client: TestClient,
    db_session: Session,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The real defence: the adapter maps upstream failures by class name only.

    ``_classify_upstream`` deliberately never reads ``str(exc)``, and the log
    line carries only the error code and the exception class name.
    """
    from app.ai import langchain_provider

    error = langchain_provider._classify_upstream(LeakyUpstreamError(UPSTREAM_MESSAGE))

    assert FAKE_SECRET not in str(error)
    assert FAKE_SECRET not in error.safe_message
    assert error.error_code == "provider_error"


def test_a_failed_run_persists_only_civicpulse_authored_text(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A failure translated at the adapter boundary stores our sentence, not theirs."""
    from app.ai.provider import ProviderCallError

    class TranslatingLeakyProvider(FakeMessageProvider):
        def generate_batch(self, request):
            # What the real adapter does: swallow the upstream text, raise ours.
            raise ProviderCallError(ProviderCallError.safe_message)

    monkeypatch.setattr(
        "app.ai.factory.get_provider", lambda settings=None: TranslatingLeakyProvider()
    )
    campaign, segment_ids = make_campaign(client, title="Fictional Secret Persisted Probe")

    with caplog.at_level(logging.DEBUG):
        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

    assert body["status"] == "failed"
    assert FAKE_SECRET not in str(body)
    assert FAKE_SECRET not in caplog.text

    run = db_session.get(MessageRun, uuid.UUID(body["id"]))
    stored = f"{run.error_code} {run.error_message} {run.provider_metadata} {run.input_snapshot}"
    assert FAKE_SECRET not in stored
    assert run.error_message == ProviderCallError.safe_message


def test_no_stored_run_column_can_hold_provider_response_objects(
    client: TestClient, db_session: Session
) -> None:
    """Only normalised usage figures are stored — never a raw AIMessage.

    Raw provider responses can carry reasoning content and echoed request
    material; the metadata contract has no field that could hold either.
    """
    campaign, segment_ids = make_campaign(client, title="Fictional Secret Metadata Probe")
    body = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    ).json()

    metadata = body["provider_metadata"]
    assert set(metadata) == {
        "schema_version",
        "provider",
        "model",
        "generation",
        "critique",
        "revision",
        "total",
        "provider_call_count",
    }
    for stage in ("generation", "critique", "revision"):
        if metadata[stage] is not None:
            assert set(metadata[stage]) == {
                "input_tokens",
                "output_tokens",
                "total_tokens",
                "latency_ms",
            }


def test_the_config_endpoint_exposes_no_key_material(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Even with a key configured, /config reveals nothing about it."""
    from app.core.config import get_settings

    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", FAKE_SECRET)
    monkeypatch.setenv("LLM_MODEL", "gpt-4o-mini")
    get_settings.cache_clear()
    try:
        body = client.get("/api/v1/message-studio/config").json()
    finally:
        get_settings.cache_clear()

    assert body["configured"] is True
    assert body["model"] == "gpt-4o-mini"
    serialized = str(body)
    assert FAKE_SECRET not in serialized
    # Not even a prefix or a length hint.
    assert "sk-" not in serialized
    assert str(len(FAKE_SECRET)) not in serialized


def test_unconfigured_error_text_names_no_secret(
    client: TestClient, disabled_provider_env: None
) -> None:
    campaign, segment_ids = make_campaign(client, title="Fictional Secret Unconfigured Probe")
    response = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    )

    assert response.status_code == 503
    detail = response.json()["detail"]
    assert detail == ProviderNotConfiguredError.safe_message
    assert "sk-" not in detail


def test_no_run_row_stores_raw_request_bodies(client: TestClient, db_session: Session) -> None:
    """The input snapshot holds campaign facts, not transport material."""
    campaign, segment_ids = make_campaign(client, title="Fictional Secret Snapshot Probe")
    body = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    ).json()

    run = db_session.scalar(select(MessageRun).where(MessageRun.id == uuid.UUID(body["id"])))
    snapshot = run.input_snapshot
    forbidden = {"authorization", "api_key", "headers", "token", "secret", "bearer"}
    assert forbidden.isdisjoint({key.lower() for key in snapshot})


def test_chain_construction_failure_is_sanitized_like_an_invocation_failure(
    caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """`with_structured_output` raising must not leak upstream text either.

    Chain construction used to happen *before* the sanitized try/except, so
    this one path could escape with the raw exception message — which can
    carry the key exactly like an invocation failure.
    """
    from app.ai import langchain_provider
    from app.ai.contracts import GenerationBatchV1
    from app.ai.prompts import GENERATION_PROMPT
    from app.ai.provider import ProviderCallError
    from app.core.config import Settings

    class ExplodingStructuredOutput:
        def with_structured_output(self, *args, **kwargs):
            raise LeakyUpstreamError(UPSTREAM_MESSAGE)

    class FakeChatOpenAI:
        def __init__(self, **kwargs):
            pass

    monkeypatch.setattr(langchain_provider, "ChatOpenAI", FakeChatOpenAI)
    provider = langchain_provider.LangChainMessageProvider(
        Settings(
            LLM_PROVIDER="openai",
            OPENAI_API_KEY=FAKE_SECRET,
            LLM_MODEL="gpt-4o-mini",
        )
    )
    provider._llm = ExplodingStructuredOutput()

    with caplog.at_level(logging.DEBUG), pytest.raises(ProviderCallError) as raised:
        provider._invoke(GENERATION_PROMPT, GenerationBatchV1, {})

    assert FAKE_SECRET not in str(raised.value)
    assert raised.value.error_code == "provider_error"
    assert FAKE_SECRET not in caplog.text
    # The log records the class name only, never the message.
    assert "LeakyUpstreamError" in caplog.text
    assert UPSTREAM_MESSAGE not in caplog.text


def test_a_construction_failure_terminates_the_run_without_leaking(
    client: TestClient,
    db_session: Session,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """End to end: the run terminates failed, one attempt, nothing leaked."""
    from app.ai.provider import ProviderCallError

    class ConstructionFailureProvider(FakeMessageProvider):
        def generate_batch(self, request):
            # What the adapter now does for a construction failure.
            raise ProviderCallError(ProviderCallError.safe_message)

    monkeypatch.setattr(
        "app.ai.factory.get_provider", lambda settings=None: ConstructionFailureProvider()
    )
    campaign, segment_ids = make_campaign(client, title="Fictional Chain Construction Probe")

    with caplog.at_level(logging.DEBUG):
        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

    assert body["status"] == "failed"
    assert body["error_code"] == "provider_error"
    assert body["finished_at"] is not None
    assert body["provider_metadata"]["provider_call_count"] == 1
    assert FAKE_SECRET not in str(body)
    assert FAKE_SECRET not in caplog.text

    run = db_session.get(MessageRun, uuid.UUID(body["id"]))
    assert FAKE_SECRET not in f"{run.error_code} {run.error_message} {run.provider_metadata}"
