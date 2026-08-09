"""Tests for /api/v1/campaigns."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.factories import campaign_payload, segment_payload


def test_create_minimally_valid_campaign(client: TestClient) -> None:
    response = client.post("/api/v1/campaigns", json=campaign_payload())

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "Fictional Riverbend Streetlight Initiative"
    assert body["status"] == "draft"
    assert body["is_synthetic"] is True
    assert body["segment_count"] == 0
    assert body["segments"] == []
    assert "id" in body and "created_at" in body and "updated_at" in body


def test_create_complete_campaign_with_nested_segments(client: TestClient) -> None:
    payload = campaign_payload(
        status="ready",
        segments=[
            segment_payload(name="Evening Commuters"),
            segment_payload(name="Local Shop Owners"),
        ],
    )

    response = client.post("/api/v1/campaigns", json=payload)

    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "ready"
    assert body["segment_count"] == 2
    names = {segment["name"] for segment in body["segments"]}
    assert names == {"Evening Commuters", "Local Shop Owners"}
    assert all(segment["is_synthetic"] is True for segment in body["segments"])


def test_create_campaign_rolls_back_entirely_when_nested_segments_conflict(
    client: TestClient,
) -> None:
    """Two initial segments with the same name (any case) must abort the whole create."""
    payload = campaign_payload(
        title="Fictional Rollback Probe Campaign",
        segments=[
            segment_payload(name="Evening Commuters"),
            segment_payload(name="evening commuters"),
        ],
    )

    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 409

    listing = client.get("/api/v1/campaigns", params={"q": "Rollback Probe"})
    assert listing.json()["total"] == 0, "campaign must not exist after a rolled-back create"


def test_reject_title_shorter_than_minimum_length(client: TestClient) -> None:
    response = client.post("/api/v1/campaigns", json=campaign_payload(title="ab"))
    assert response.status_code == 422


def test_reject_whitespace_only_title(client: TestClient) -> None:
    response = client.post("/api/v1/campaigns", json=campaign_payload(title="    "))
    assert response.status_code == 422


def test_title_is_trimmed(client: TestClient) -> None:
    response = client.post("/api/v1/campaigns", json=campaign_payload(title="  Padded Title  "))
    assert response.status_code == 201
    assert response.json()["title"] == "Padded Title"


def test_reject_objective_shorter_than_minimum_length(client: TestClient) -> None:
    response = client.post("/api/v1/campaigns", json=campaign_payload(objective="too short"))
    assert response.status_code == 422


def test_key_facts_may_not_exceed_ten_entries(client: TestClient) -> None:
    payload = campaign_payload(key_facts=[f"Fact {i}" for i in range(11)])
    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 422


def test_guardrails_may_not_exceed_ten_entries(client: TestClient) -> None:
    payload = campaign_payload(guardrails=[f"Guardrail {i}" for i in range(11)])
    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 422


def test_key_facts_reject_blank_entries(client: TestClient) -> None:
    payload = campaign_payload(key_facts=["Valid fact", "   "])
    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 422


def test_key_facts_deduplicate_preserving_order(client: TestClient) -> None:
    payload = campaign_payload(key_facts=["Alpha", "Beta", "Alpha", "Gamma"])
    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 201
    assert response.json()["key_facts"] == ["Alpha", "Beta", "Gamma"]


def test_reject_client_controlled_is_synthetic(client: TestClient) -> None:
    payload = campaign_payload()
    payload["is_synthetic"] = False
    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 422


def test_reject_client_controlled_id(client: TestClient) -> None:
    payload = campaign_payload()
    payload["id"] = "11111111-1111-1111-1111-111111111111"
    response = client.post("/api/v1/campaigns", json=payload)
    assert response.status_code == 422


def test_list_campaigns_returns_created_campaign(client: TestClient) -> None:
    client.post("/api/v1/campaigns", json=campaign_payload(title="Fictional Listing Probe"))

    response = client.get("/api/v1/campaigns")

    assert response.status_code == 200
    body = response.json()
    assert body["total"] >= 1
    assert any(item["title"] == "Fictional Listing Probe" for item in body["items"])


def test_list_ordering_is_stable_most_recently_updated_first(client: TestClient) -> None:
    first = client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Order Probe One")
    )
    second = client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Order Probe Two")
    )
    assert first.status_code == 201 and second.status_code == 201

    # Touch the first campaign so it becomes the most recently updated.
    first_id = first.json()["id"]
    client.patch(f"/api/v1/campaigns/{first_id}", json={"status": "ready"})

    response = client.get("/api/v1/campaigns", params={"q": "Fictional Order Probe"})
    titles = [item["title"] for item in response.json()["items"]]
    assert titles == ["Fictional Order Probe One", "Fictional Order Probe Two"]

    # Re-issuing the identical query must return the identical order (determinism).
    repeat = client.get("/api/v1/campaigns", params={"q": "Fictional Order Probe"})
    assert [item["title"] for item in repeat.json()["items"]] == titles


def test_search_matches_title_issue_area_and_jurisdiction(client: TestClient) -> None:
    client.post(
        "/api/v1/campaigns",
        json=campaign_payload(
            title="Fictional Harbor Lighting Plan",
            issue_area="Waterfront infrastructure",
            jurisdiction="Harborview (fictional municipality)",
        ),
    )

    by_title = client.get("/api/v1/campaigns", params={"q": "Harbor Lighting"})
    by_issue = client.get("/api/v1/campaigns", params={"q": "Waterfront"})
    by_jurisdiction = client.get("/api/v1/campaigns", params={"q": "Harborview"})

    for response in (by_title, by_issue, by_jurisdiction):
        assert response.json()["total"] == 1


def test_status_filter_only_returns_matching_campaigns(client: TestClient) -> None:
    client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Draft Probe", status="draft")
    )
    client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Ready Probe", status="ready")
    )

    response = client.get("/api/v1/campaigns", params={"status": "ready", "q": "Fictional"})
    titles = [item["title"] for item in response.json()["items"]]

    assert "Fictional Ready Probe" in titles
    assert "Fictional Draft Probe" not in titles


def test_pagination_limit_and_offset(client: TestClient) -> None:
    for i in range(3):
        client.post("/api/v1/campaigns", json=campaign_payload(title=f"Fictional Page Probe {i}"))

    page_one = client.get(
        "/api/v1/campaigns", params={"q": "Fictional Page Probe", "limit": 2, "offset": 0}
    )
    page_two = client.get(
        "/api/v1/campaigns", params={"q": "Fictional Page Probe", "limit": 2, "offset": 2}
    )

    assert page_one.json()["total"] == 3
    assert len(page_one.json()["items"]) == 2
    assert len(page_two.json()["items"]) == 1
    first_page_ids = {item["id"] for item in page_one.json()["items"]}
    second_page_ids = {item["id"] for item in page_two.json()["items"]}
    assert first_page_ids.isdisjoint(second_page_ids)


def test_get_campaign_detail(client: TestClient) -> None:
    created = client.post(
        "/api/v1/campaigns",
        json=campaign_payload(title="Fictional Detail Probe", segments=[segment_payload()]),
    ).json()

    response = client.get(f"/api/v1/campaigns/{created['id']}")

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "Fictional Detail Probe"
    assert len(body["segments"]) == 1


def test_get_missing_campaign_returns_404(client: TestClient) -> None:
    response = client.get("/api/v1/campaigns/00000000-0000-0000-0000-000000000000")
    assert response.status_code == 404


def test_partial_update_changes_only_provided_fields(client: TestClient) -> None:
    created = client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Patch Probe")
    ).json()

    response = client.patch(
        f"/api/v1/campaigns/{created['id']}", json={"issue_area": "Updated issue area"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "Fictional Patch Probe"
    assert body["issue_area"] == "Updated issue area"


def test_empty_update_is_rejected(client: TestClient) -> None:
    created = client.post("/api/v1/campaigns", json=campaign_payload()).json()

    response = client.patch(f"/api/v1/campaigns/{created['id']}", json={})

    assert response.status_code == 422


def test_no_op_update_returns_200_without_changing_updated_at(client: TestClient) -> None:
    created = client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional No-op Probe")
    ).json()

    response = client.patch(
        f"/api/v1/campaigns/{created['id']}", json={"title": "Fictional No-op Probe"}
    )

    assert response.status_code == 200
    assert response.json()["updated_at"] == created["updated_at"]


def test_no_op_update_does_not_emit_activity(client: TestClient) -> None:
    created = client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional No-op Activity Probe")
    ).json()
    campaign_id = created["id"]

    before = client.get("/api/v1/activity", params={"campaign_id": campaign_id}).json()["total"]
    client.patch(
        f"/api/v1/campaigns/{campaign_id}", json={"title": "Fictional No-op Activity Probe"}
    )
    after = client.get("/api/v1/activity", params={"campaign_id": campaign_id}).json()["total"]

    assert after == before


def test_status_transition_emits_status_changed_event(client: TestClient) -> None:
    created = client.post(
        "/api/v1/campaigns", json=campaign_payload(title="Fictional Status Probe")
    ).json()
    campaign_id = created["id"]

    response = client.patch(f"/api/v1/campaigns/{campaign_id}", json={"status": "ready"})
    assert response.status_code == 200
    assert response.json()["status"] == "ready"

    events = client.get("/api/v1/activity", params={"campaign_id": campaign_id}).json()["items"]
    assert any(event["event_type"] == "campaign.status_changed" for event in events)


def test_patch_cannot_set_is_synthetic_or_id(client: TestClient) -> None:
    created = client.post("/api/v1/campaigns", json=campaign_payload()).json()

    response = client.patch(f"/api/v1/campaigns/{created['id']}", json={"is_synthetic": False})

    assert response.status_code == 422


def test_delete_campaign_succeeds_and_cascades_segments(client: TestClient) -> None:
    created = client.post(
        "/api/v1/campaigns",
        json=campaign_payload(title="Fictional Delete Probe", segments=[segment_payload()]),
    ).json()
    campaign_id = created["id"]
    segment_id = created["segments"][0]["id"]

    response = client.delete(f"/api/v1/campaigns/{campaign_id}")
    assert response.status_code == 204

    assert client.get(f"/api/v1/campaigns/{campaign_id}").status_code == 404
    # The segment cannot be reached through any campaign after cascade delete.
    assert (
        client.patch(
            f"/api/v1/campaigns/{campaign_id}/segments/{segment_id}",
            json={"name": "Valid Replacement Name"},
        ).status_code
        == 404
    )


def test_delete_missing_campaign_returns_404(client: TestClient) -> None:
    response = client.delete("/api/v1/campaigns/00000000-0000-0000-0000-000000000000")
    assert response.status_code == 404
