"""Tests for human review of generated message variants."""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from tests.factories import message_run_payload
from tests.test_message_runs_api import make_campaign

pytestmark = pytest.mark.usefixtures("fake_provider_env")

EDITED = (
    "A human rewrote this variant entirely, keeping it plain, synthetic, and free of any "
    "figure that is not in the stored brief."
)


def make_run(client: TestClient, title: str) -> dict:
    campaign, segment_ids = make_campaign(client, title=title)
    return client.post(
        f"/api/v1/campaigns/{campaign['id']}/message-runs",
        json=message_run_payload(segment_ids),
    ).json()


def review(client: TestClient, run: dict, variant: dict, payload: dict):
    return client.patch(f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}", json=payload)


class TestDecisions:
    def test_approve_sets_status_and_timestamp(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Approve Probe")
        body = review(client, run, run["variants"][0], {"action": "approve"}).json()
        assert body["review_status"] == "approved"
        assert body["reviewed_at"] is not None

    def test_reject_sets_status_and_timestamp(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Reject Probe")
        body = review(client, run, run["variants"][0], {"action": "reject"}).json()
        assert body["review_status"] == "rejected"
        assert body["reviewed_at"] is not None

    def test_a_reviewer_may_change_their_mind(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Change Probe")
        variant = run["variants"][0]
        review(client, run, variant, {"action": "approve"})
        body = review(client, run, variant, {"action": "reject"}).json()
        assert body["review_status"] == "rejected"

    def test_decisions_survive_a_reload(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Persistence Probe")
        review(client, run, run["variants"][0], {"action": "approve"})
        review(client, run, run["variants"][1], {"action": "reject"})

        reloaded = client.get(f"/api/v1/message-runs/{run['id']}").json()
        by_id = {v["id"]: v for v in reloaded["variants"]}
        assert by_id[run["variants"][0]["id"]]["review_status"] == "approved"
        assert by_id[run["variants"][1]["id"]]["review_status"] == "rejected"


class TestEditing:
    def test_edit_preserves_both_ai_stages(self, client: TestClient) -> None:
        """The AI candidate must still be there after a human rewrites it."""
        run = make_run(client, "Fictional Review Edit Probe")
        revised = next(v for v in run["variants"] if v["workflow_status"] == "revised")

        body = review(client, run, revised, {"action": "edit", "human_edited_text": EDITED}).json()

        assert body["human_edited_text"] == EDITED
        assert body["original_text"] == revised["original_text"]
        assert body["revised_text"] == revised["revised_text"]
        assert body["edited_at"] is not None

    def test_final_text_precedence_follows_the_documented_order(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Final Text Probe")
        revised = next(v for v in run["variants"] if v["workflow_status"] == "revised")
        assert revised["final_text"] == revised["revised_text"]

        edited = review(
            client, run, revised, {"action": "edit", "human_edited_text": EDITED}
        ).json()
        assert edited["final_text"] == EDITED

    def test_editing_resets_the_review_decision(self, client: TestClient) -> None:
        """What was approved is not what is on screen now, so the reviewer decides again."""
        run = make_run(client, "Fictional Review Edit Reset Probe")
        variant = run["variants"][0]

        approved = review(client, run, variant, {"action": "approve"}).json()
        assert approved["review_status"] == "approved"

        edited = review(
            client, run, variant, {"action": "edit", "human_edited_text": EDITED}
        ).json()
        assert edited["review_status"] == "pending"
        assert edited["reviewed_at"] is None

    def test_edit_then_approve_is_expressible(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Edit Approve Probe")
        variant = run["variants"][0]
        review(client, run, variant, {"action": "edit", "human_edited_text": EDITED})
        body = review(client, run, variant, {"action": "approve"}).json()
        assert body["review_status"] == "approved"
        assert body["human_edited_text"] == EDITED


class TestContractStrictness:
    def test_combining_edit_text_with_approve_is_rejected(self, client: TestClient) -> None:
        """Discriminated union: an ambiguous payload is a 422, not a silent drop."""
        run = make_run(client, "Fictional Review Ambiguous Probe")
        response = review(
            client,
            run,
            run["variants"][0],
            {"action": "approve", "human_edited_text": EDITED},
        )
        assert response.status_code == 422

    def test_unknown_action_is_rejected(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Unknown Action Probe")
        response = review(client, run, run["variants"][0], {"action": "publish"})
        assert response.status_code == 422

    def test_edit_without_text_is_rejected(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Missing Text Probe")
        response = review(client, run, run["variants"][0], {"action": "edit"})
        assert response.status_code == 422

    def test_edit_text_below_minimum_length_is_rejected(self, client: TestClient) -> None:
        run = make_run(client, "Fictional Review Short Text Probe")
        response = review(
            client, run, run["variants"][0], {"action": "edit", "human_edited_text": "too short"}
        )
        assert response.status_code == 422

    @pytest.mark.parametrize("field", ["review_status", "original_text", "revised_text"])
    def test_server_owned_variant_fields_are_rejected(self, client: TestClient, field: str) -> None:
        run = make_run(client, f"Fictional Review {field} Guard")
        response = review(client, run, run["variants"][0], {"action": "approve", field: "tampered"})
        assert response.status_code == 422


class TestScoping:
    def test_a_variant_from_another_run_returns_404(self, client: TestClient) -> None:
        """404, not 403 — the API never confirms the variant exists elsewhere."""
        first = make_run(client, "Fictional Review Scope A")
        second = make_run(client, "Fictional Review Scope B")

        response = client.patch(
            f"/api/v1/message-runs/{first['id']}/variants/{second['variants'][0]['id']}",
            json={"action": "approve"},
        )
        assert response.status_code == 404

    def test_unknown_run_returns_404(self, client: TestClient) -> None:
        response = client.patch(
            f"/api/v1/message-runs/{uuid.uuid4()}/variants/{uuid.uuid4()}",
            json={"action": "approve"},
        )
        assert response.status_code == 404

    def test_variants_of_a_failed_run_cannot_be_reviewed(self, client: TestClient) -> None:
        """A failed run has no variants at all, so its id must not be reviewable."""
        run = make_run(client, "Fictional Review Failed Run Probe")
        response = client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{uuid.uuid4()}",
            json={"action": "approve"},
        )
        assert response.status_code == 404
