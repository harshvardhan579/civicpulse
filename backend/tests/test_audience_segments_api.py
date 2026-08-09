"""Tests for /api/v1/campaigns/{campaign_id}/segments."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.factories import campaign_payload, segment_payload


def _create_campaign(client: TestClient, **overrides) -> dict:
    return client.post("/api/v1/campaigns", json=campaign_payload(**overrides)).json()


def test_create_segment(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Create Probe")

    response = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments",
        json=segment_payload(name="Evening Commuters"),
    )

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Evening Commuters"
    assert body["campaign_id"] == campaign["id"]
    assert body["is_synthetic"] is True


def test_list_segments_returns_creation_order(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment List Probe")
    client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload(name="First Segment")
    )
    client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload(name="Second Segment")
    )

    response = client.get(f"/api/v1/campaigns/{campaign['id']}/segments")

    assert response.status_code == 200
    names = [segment["name"] for segment in response.json()]
    assert names == ["First Segment", "Second Segment"]


def test_update_segment_changes_only_provided_fields(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Update Probe")
    segment = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload(name="Original Name")
    ).json()

    response = client.patch(
        f"/api/v1/campaigns/{campaign['id']}/segments/{segment['id']}",
        json={"perspective": "An updated synthetic perspective for this segment."},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Original Name"
    assert body["perspective"] == "An updated synthetic perspective for this segment."


def test_update_segment_rejects_empty_payload(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Empty Update Probe")
    segment = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload()
    ).json()

    response = client.patch(f"/api/v1/campaigns/{campaign['id']}/segments/{segment['id']}", json={})

    assert response.status_code == 422


def test_delete_segment(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Delete Probe")
    segment = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload()
    ).json()

    response = client.delete(f"/api/v1/campaigns/{campaign['id']}/segments/{segment['id']}")
    assert response.status_code == 204

    listing = client.get(f"/api/v1/campaigns/{campaign['id']}/segments")
    assert listing.json() == []


def test_duplicate_segment_name_returns_409(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Duplicate Probe")
    client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments",
        json=segment_payload(name="Evening Commuters"),
    )

    response = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments",
        json=segment_payload(name="Evening Commuters"),
    )

    assert response.status_code == 409


def test_duplicate_segment_name_is_case_insensitive(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Case Probe")
    client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments",
        json=segment_payload(name="Evening Commuters"),
    )

    response = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments",
        json=segment_payload(name="EVENING COMMUTERS"),
    )

    assert response.status_code == 409


def test_renaming_a_segments_own_casing_is_allowed(client: TestClient) -> None:
    """Changing only the capitalization of a segment's own name is not a conflict with itself."""
    campaign = _create_campaign(client, title="Fictional Segment Self-Rename Probe")
    segment = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments",
        json=segment_payload(name="Evening Commuters"),
    ).json()

    response = client.patch(
        f"/api/v1/campaigns/{campaign['id']}/segments/{segment['id']}",
        json={"name": "evening commuters"},
    )

    assert response.status_code == 200
    assert response.json()["name"] == "evening commuters"


def test_segments_scoped_to_missing_campaign_return_404(client: TestClient) -> None:
    response = client.get("/api/v1/campaigns/00000000-0000-0000-0000-000000000000/segments")
    assert response.status_code == 404

    response = client.post(
        "/api/v1/campaigns/00000000-0000-0000-0000-000000000000/segments", json=segment_payload()
    )
    assert response.status_code == 404


def test_missing_segment_returns_404(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Missing Segment Probe")

    response = client.patch(
        f"/api/v1/campaigns/{campaign['id']}/segments/00000000-0000-0000-0000-000000000000",
        json={"name": "Doesn't Matter Name"},
    )

    assert response.status_code == 404


def test_segment_cannot_be_accessed_through_a_different_campaign(client: TestClient) -> None:
    campaign_a = _create_campaign(client, title="Fictional Segment Owner Campaign")
    campaign_b = _create_campaign(client, title="Fictional Segment Intruder Campaign")
    segment = client.post(
        f"/api/v1/campaigns/{campaign_a['id']}/segments", json=segment_payload()
    ).json()

    response = client.patch(
        f"/api/v1/campaigns/{campaign_b['id']}/segments/{segment['id']}",
        json={"name": "Hijacked Name Attempt"},
    )
    assert response.status_code == 404

    response = client.delete(f"/api/v1/campaigns/{campaign_b['id']}/segments/{segment['id']}")
    assert response.status_code == 404

    # It remains fully intact through its real campaign.
    still_there = client.get(f"/api/v1/campaigns/{campaign_a['id']}/segments")
    assert len(still_there.json()) == 1


def test_priorities_may_not_exceed_eight_entries(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Array Limit Probe")
    payload = segment_payload(priorities=[f"Priority {i}" for i in range(9)])

    response = client.post(f"/api/v1/campaigns/{campaign['id']}/segments", json=payload)

    assert response.status_code == 422


def test_reject_client_controlled_is_synthetic_on_segment(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Segment Synthetic Probe")
    payload = segment_payload()
    payload["is_synthetic"] = False

    response = client.post(f"/api/v1/campaigns/{campaign['id']}/segments", json=payload)

    assert response.status_code == 422


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("id", "11111111-1111-1111-1111-111111111111"),
        ("campaign_id", "22222222-2222-2222-2222-222222222222"),
        ("is_synthetic", False),
        ("created_at", "2020-01-01T00:00:00Z"),
        ("updated_at", "2020-01-01T00:00:00Z"),
    ],
)
def test_segment_create_rejects_every_server_owned_field(
    client: TestClient, field: str, value: object
) -> None:
    """Server-owned fields must be refused outright, not quietly discarded.

    ``AudienceSegmentCreate`` has no field for any of these, and forbids
    extras — so each one is a 422 rather than a 201 whose response happens to
    carry the real server value. The distinction matters: silently ignoring
    ``is_synthetic: false`` would let a caller believe it had stored
    non-synthetic data, and silently ignoring ``campaign_id`` would let a
    caller believe it had written a segment into a different campaign.
    """
    campaign = _create_campaign(client, title=f"Fictional Segment {field} Probe")
    payload = segment_payload()
    payload[field] = value

    response = client.post(f"/api/v1/campaigns/{campaign['id']}/segments", json=payload)

    assert response.status_code == 422
    errors = response.json()["detail"]
    assert any(error["loc"][-1] == field for error in errors), errors

    # And nothing was written on the way to that rejection.
    listing = client.get(f"/api/v1/campaigns/{campaign['id']}/segments")
    assert listing.json() == []
