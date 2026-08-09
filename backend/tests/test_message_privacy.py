"""Schema-level privacy guards for the Message Studio.

These assert against ``Base.metadata`` rather than against behaviour, so adding
a column like ``respondent_email`` or ``party_affiliation`` fails the suite
rather than only failing code review.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.models import Base
from app.models.message_run import MessageRun
from app.models.message_variant import MessageVariant
from tests.factories import message_run_payload
from tests.test_message_runs_api import make_campaign

# Matched against underscore-separated *tokens*, not raw substrings: a
# substring check flags `error_message` for containing "age", which is exactly
# the kind of false positive that gets a guard test deleted instead of fixed.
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
    }
)

PHASE_2_TABLES = ("message_runs", "message_variants")


def _tokens(column_name: str) -> set[str]:
    return set(column_name.lower().split("_"))


@pytest.mark.parametrize("table_name", PHASE_2_TABLES)
def test_no_phase_2_column_name_suggests_personal_data(table_name: str) -> None:
    table = Base.metadata.tables[table_name]
    offenders = sorted(
        column.name for column in table.columns if _tokens(column.name) & PROHIBITED_TOKENS
    )
    assert offenders == [], f"{table_name} exposes prohibited column(s): {offenders}"


def test_the_guard_actually_catches_a_prohibited_name() -> None:
    """A guard that cannot fail is not a guard.

    Pins the matcher itself, so a future edit that neuters it (say, by
    emptying the token set) fails here rather than passing silently.
    """
    for name in ("respondent_email", "ip_address", "party_affiliation", "voter_id"):
        assert _tokens(name) & PROHIBITED_TOKENS, name
    for name in ("error_message", "original_text", "revision_reason", "started_at"):
        assert not (_tokens(name) & PROHIBITED_TOKENS), name


def test_neither_phase_2_model_has_a_recipient_or_delivery_concept() -> None:
    """No outbound sending exists, so nothing may model a destination.

    A column implying a recipient would be the first step toward a feature this
    project explicitly does not have.
    """
    for model in (MessageRun, MessageVariant):
        names = {column.name for column in model.__table__.columns}
        assert not any(
            name in names
            for name in ("sent_at", "delivered_at", "recipient_id", "published_at", "channel_id")
        )


def test_is_synthetic_is_not_settable_and_defaults_true(client: TestClient) -> None:
    campaign, segment_ids = make_campaign(client, title="Fictional Privacy Synthetic Probe")

    rejected = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids) | {"is_synthetic": False},
    )
    assert rejected.status_code == 422

    created = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    ).json()
    assert created["is_synthetic"] is True


def test_the_snapshot_declares_the_data_is_synthetic(client: TestClient) -> None:
    """Every run carries the declaration the model was shown."""
    campaign, segment_ids = make_campaign(client, title="Fictional Privacy Declaration Probe")
    body = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    ).json()

    declaration = body["input_snapshot"]["synthetic_declaration"]
    assert "fictional and synthetic" in declaration
    assert "No real voter data" in declaration


def test_the_snapshot_carries_no_sensitive_segment_traits(client: TestClient) -> None:
    """Segments have no demographic fields in Phase 1, and none may appear here."""
    campaign, segment_ids = make_campaign(client, title="Fictional Privacy Segment Probe")
    body = client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    ).json()

    for segment in body["input_snapshot"]["segments"]:
        assert set(segment) == {
            "ref",
            "segment_id",
            "name",
            "perspective",
            "priorities",
            "concerns",
            "information_needs",
        }


pytestmark = pytest.mark.usefixtures("fake_provider_env")
