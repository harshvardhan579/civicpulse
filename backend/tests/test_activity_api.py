"""Tests for /api/v1/activity and activity-emission behavior."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.factories import campaign_payload, segment_payload


def _create_campaign(client: TestClient, **overrides) -> dict:
    return client.post("/api/v1/campaigns", json=campaign_payload(**overrides)).json()


def test_campaign_creation_emits_created_event(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Create Probe")

    events = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["items"]

    assert len(events) == 1
    assert events[0]["event_type"] == "campaign.created"
    assert events[0]["entity_type"] == "campaign"
    assert events[0]["entity_id"] == campaign["id"]


def test_campaign_update_emits_updated_event(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Update Probe")

    client.patch(f"/api/v1/campaigns/{campaign['id']}", json={"issue_area": "Revised issue area"})

    events = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["items"]
    assert any(event["event_type"] == "campaign.updated" for event in events)


def test_status_change_emits_its_own_event_type(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Status Probe")

    client.patch(f"/api/v1/campaigns/{campaign['id']}", json={"status": "archived"})

    events = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["items"]
    assert any(event["event_type"] == "campaign.status_changed" for event in events)


def test_segment_mutations_emit_events(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Segment Probe")

    segment = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload()
    ).json()
    client.patch(
        f"/api/v1/campaigns/{campaign['id']}/segments/{segment['id']}",
        json={"perspective": "Revised synthetic perspective text for this segment."},
    )
    client.delete(f"/api/v1/campaigns/{campaign['id']}/segments/{segment['id']}")

    events = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["items"]
    event_types = {event["event_type"] for event in events}
    assert {
        "audience_segment.created",
        "audience_segment.updated",
        "audience_segment.deleted",
    }.issubset(event_types)


def test_failed_mutation_does_not_emit_activity(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Failure Probe")
    before = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["total"]

    # Title too short: rejected at validation, before any service logic runs.
    failed = client.patch(f"/api/v1/campaigns/{campaign['id']}", json={"title": "ab"})
    assert failed.status_code == 422

    after = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["total"]
    assert after == before


def test_failed_segment_creation_does_not_emit_activity(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Segment Failure Probe")
    client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload(name="Taken Name")
    )
    before = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["total"]

    conflict = client.post(
        f"/api/v1/campaigns/{campaign['id']}/segments", json=segment_payload(name="Taken Name")
    )
    assert conflict.status_code == 409

    after = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["total"]
    assert after == before


def test_no_op_update_does_not_emit_misleading_activity(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity No-op Probe")
    before = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["total"]

    client.patch(
        f"/api/v1/campaigns/{campaign['id']}", json={"title": "Fictional Activity No-op Probe"}
    )

    after = client.get("/api/v1/activity", params={"campaign_id": campaign["id"]}).json()["total"]
    assert after == before


def test_campaign_deletion_retains_an_understandable_event(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Deletion Probe")
    campaign_id = campaign["id"]

    client.delete(f"/api/v1/campaigns/{campaign_id}")

    events = client.get("/api/v1/activity", params={"event_type": "campaign.deleted"}).json()[
        "items"
    ]
    deletion_event = next(e for e in events if e["entity_id"] == campaign_id)
    assert deletion_event["campaign_id"] is None
    assert "Fictional Activity Deletion Probe" in deletion_event["description"]


def test_activity_filters_by_campaign_id(client: TestClient) -> None:
    campaign_a = _create_campaign(client, title="Fictional Activity Filter Campaign A")
    campaign_b = _create_campaign(client, title="Fictional Activity Filter Campaign B")

    events_a = client.get("/api/v1/activity", params={"campaign_id": campaign_a["id"]}).json()[
        "items"
    ]
    events_b = client.get("/api/v1/activity", params={"campaign_id": campaign_b["id"]}).json()[
        "items"
    ]

    assert all(e["campaign_id"] == campaign_a["id"] for e in events_a)
    assert all(e["campaign_id"] == campaign_b["id"] for e in events_b)


def test_activity_filters_by_event_type(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Event Type Probe")
    client.patch(f"/api/v1/campaigns/{campaign['id']}", json={"status": "ready"})

    response = client.get(
        "/api/v1/activity",
        params={"campaign_id": campaign["id"], "event_type": "campaign.status_changed"},
    )

    items = response.json()["items"]
    assert len(items) == 1
    assert items[0]["event_type"] == "campaign.status_changed"


def test_activity_is_newest_first_with_deterministic_pagination(client: TestClient) -> None:
    campaign = _create_campaign(client, title="Fictional Activity Order Probe")
    for i in range(3):
        client.post(
            f"/api/v1/campaigns/{campaign['id']}/segments",
            json=segment_payload(name=f"Segment {i}"),
        )

    page_one = client.get(
        "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 2, "offset": 0}
    ).json()
    page_two = client.get(
        "/api/v1/activity", params={"campaign_id": campaign["id"], "limit": 2, "offset": 2}
    ).json()

    all_ids = [item["id"] for item in page_one["items"]] + [
        item["id"] for item in page_two["items"]
    ]
    assert len(all_ids) == len(set(all_ids)), "pages must not overlap"
    timestamps = [item["created_at"] for item in page_one["items"] + page_two["items"]]
    assert timestamps == sorted(timestamps, reverse=True)


def test_activity_endpoint_has_no_write_methods(client: TestClient) -> None:
    """Clients cannot create, edit, or delete activity events directly."""
    assert client.post("/api/v1/activity", json={}).status_code in (404, 405)
    assert client.patch(
        "/api/v1/activity/00000000-0000-0000-0000-000000000000", json={}
    ).status_code in (404, 405)
    assert client.delete("/api/v1/activity/00000000-0000-0000-0000-000000000000").status_code in (
        404,
        405,
    )
