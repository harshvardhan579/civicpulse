"""Tests for /api/v1/overview."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.factories import campaign_payload, segment_payload


def test_overview_on_empty_database(client: TestClient) -> None:
    response = client.get("/api/v1/overview")

    assert response.status_code == 200
    body = response.json()
    assert body["total_campaigns"] == 0
    assert body["draft_campaigns"] == 0
    assert body["ready_campaigns"] == 0
    assert body["archived_campaigns"] == 0
    assert body["total_audience_segments"] == 0
    assert body["recent_campaigns"] == []
    assert body["recent_activity"] == []


def test_overview_reflects_real_counts(client: TestClient) -> None:
    client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Overview Draft", status="draft")
    )
    client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Overview Ready", status="ready")
    )
    client.post(
        "/api/v1/campaigns",
        json=campaign_payload(title="Fictional Overview Archived", status="archived"),
    )

    body = client.get("/api/v1/overview").json()

    assert body["total_campaigns"] == 3
    assert body["draft_campaigns"] == 1
    assert body["ready_campaigns"] == 1
    assert body["archived_campaigns"] == 1


def test_overview_counts_audience_segments_across_campaigns(client: TestClient) -> None:
    campaign = client.post(
        "/api/v1/campaigns",
        json=campaign_payload(
            title="Fictional Overview Segment Count",
            segments=[segment_payload(name="Segment A"), segment_payload(name="Segment B")],
        ),
    ).json()
    client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload(name="Segment C")
    )

    body = client.get("/api/v1/overview").json()

    assert body["total_audience_segments"] == 3


def test_overview_recent_campaigns_reflect_latest_activity(client: TestClient) -> None:
    client.post("/api/v1/campaigns", json=campaign_payload(title="Fictional Overview Recent Probe"))

    body = client.get("/api/v1/overview").json()

    titles = [c["title"] for c in body["recent_campaigns"]]
    assert "Fictional Overview Recent Probe" in titles


def test_overview_recent_activity_reflects_latest_events(client: TestClient) -> None:
    client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Overview Activity Probe")
    )

    body = client.get("/api/v1/overview").json()

    descriptions = [e["description"] for e in body["recent_activity"]]
    assert any("Fictional Overview Activity Probe" in d for d in descriptions)


def test_overview_has_no_fields_for_nonexistent_features(client: TestClient) -> None:
    """No message/survey/sentiment/AI metric exists because those features don't."""
    body = client.get("/api/v1/overview").json()

    forbidden_substrings = ("message", "survey", "sentiment", "accuracy", "poll", "engagement")
    for key in body:
        lowered = key.lower()
        assert not any(term in lowered for term in forbidden_substrings), key
