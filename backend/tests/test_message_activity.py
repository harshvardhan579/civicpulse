"""Activity behaviour for the Message Studio.

The granularity rule is the point of this file: a run that makes three provider
calls and produces four variants emits **two** activity rows. Per-call or
per-variant events would flood the feed and destroy the thing it is for.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.factories import message_run_payload
from tests.test_message_runs_api import (
    install_provider,  # noqa: F401 - fixture
    make_campaign,
)

pytestmark = pytest.mark.usefixtures("fake_provider_env")

EDITED = (
    "A human rewrote this variant, keeping it plain and free of any figure absent from "
    "the stored brief."
)


def events(client: TestClient, campaign_id: str) -> list[dict]:
    return client.get("/api/v1/activity", params={"campaign_id": campaign_id, "limit": 100}).json()[
        "items"
    ]


def types(client: TestClient, campaign_id: str) -> list[str]:
    return [event["event_type"] for event in events(client, campaign_id)]


class TestRunGranularity:
    def test_a_successful_run_emits_exactly_two_events(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Success Probe")
        before = len(types(client, campaign["id"]))

        client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        emitted = types(client, campaign["id"])[: len(types(client, campaign["id"])) - before]
        assert emitted.count("message_run.created") == 1
        assert emitted.count("message_run.completed") == 1
        assert len(emitted) == 2

    def test_no_activity_is_emitted_per_provider_call_or_per_variant(
        self, client: TestClient
    ) -> None:
        """Four variants and three provider calls still mean two rows."""
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Volume Probe")
        before = len(types(client, campaign["id"]))

        body = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        assert body["variant_count"] == 4
        assert body["provider_metadata"]["provider_call_count"] == 3
        assert len(types(client, campaign["id"])) - before == 2

    def test_a_partial_run_uses_the_completed_event(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        """One event covers succeeded and partial; the description carries the difference."""
        install_provider(fail_stage="critique")
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Partial Probe")

        client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        completed = [
            event
            for event in events(client, campaign["id"])
            if event["event_type"] == "message_run.completed"
        ]
        assert len(completed) == 1
        assert "before a stage could not complete" in completed[0]["description"]

    def test_a_failed_run_emits_created_then_failed(
        self,
        client: TestClient,
        install_provider,  # noqa: F811
    ) -> None:
        install_provider(fail_stage="generate")
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Failed Probe")

        client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        emitted = types(client, campaign["id"])
        assert "message_run.failed" in emitted
        assert "message_run.completed" not in emitted

    def test_an_unconfigured_provider_emits_nothing(
        self, client: TestClient, disabled_provider_env: None
    ) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Disabled Probe")
        before = len(types(client, campaign["id"]))

        client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        )

        assert len(types(client, campaign["id"])) == before


class TestReviewEvents:
    def test_each_real_decision_emits_one_event(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Review Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()

        client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{run['variants'][0]['id']}",
            json={"action": "approve"},
        )
        client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{run['variants'][1]['id']}",
            json={"action": "reject"},
        )
        client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{run['variants'][2]['id']}",
            json={"action": "edit", "human_edited_text": EDITED},
        )

        emitted = types(client, campaign["id"])
        assert emitted.count("message_variant.approved") == 1
        assert emitted.count("message_variant.rejected") == 1
        assert emitted.count("message_variant.edited") == 1

    def test_a_no_op_review_emits_nothing(self, client: TestClient) -> None:
        """Re-approving an approved variant changes nothing, so it logs nothing."""
        campaign, segment_ids = make_campaign(client, title="Fictional Activity No-op Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()
        variant = run["variants"][0]

        client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}",
            json={"action": "approve"},
        )
        before = len(types(client, campaign["id"]))
        client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}",
            json={"action": "approve"},
        )

        assert len(types(client, campaign["id"])) == before

    def test_a_no_op_edit_emits_nothing(self, client: TestClient) -> None:
        campaign, segment_ids = make_campaign(client, title="Fictional Activity No-op Edit Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()
        variant = run["variants"][0]
        edit = {"action": "edit", "human_edited_text": EDITED}

        client.patch(f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}", json=edit)
        before = len(types(client, campaign["id"]))
        client.patch(f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}", json=edit)

        assert len(types(client, campaign["id"])) == before


class TestDescriptionSafety:
    def test_no_activity_description_contains_message_text(self, client: TestClient) -> None:
        """The feed logs what happened, not a copy of the content.

        Generated text and human edits both stay out of descriptions — an
        activity row is not a place to duplicate message bodies.
        """
        campaign, segment_ids = make_campaign(client, title="Fictional Activity Text Probe")
        run = client.post(
            f"/api/v1/campaigns/{campaign['id']}/message-runs",
            json=message_run_payload(segment_ids),
        ).json()
        variant = run["variants"][0]

        client.patch(
            f"/api/v1/message-runs/{run['id']}/variants/{variant['id']}",
            json={"action": "edit", "human_edited_text": EDITED},
        )

        descriptions = " ".join(event["description"] for event in events(client, campaign["id"]))
        assert variant["original_text"] not in descriptions
        assert EDITED not in descriptions
        # A distinctive fragment of the generated body must not appear either.
        assert variant["original_text"][:60] not in descriptions


class TestActivityRemainsReadOnly:
    def test_there_is_still_no_activity_write_endpoint(self, client: TestClient) -> None:
        spec = client.get("/openapi.json").json()
        assert set(spec["paths"]["/api/v1/activity"]) == {"get"}
