"""Tests for the frozen V1 contracts and the schema-version registry."""

from __future__ import annotations

import uuid

import pytest
from pydantic import ValidationError

from app.ai.contracts import (
    ClaimScanResultV1,
    CritiqueResultV1,
    DimensionJudgmentV1,
    InputSnapshotV1,
    ProviderMetadataV1,
    SnapshotSegmentV1,
)
from app.ai.schema_registry import (
    SchemaPayloadError,
    UnknownSchemaVersionError,
    dump_versioned,
    parse_versioned,
    registered_kinds,
)
from app.models.enums import MessageChannel, MessageObjective


def _judgment(rating: str = "strong") -> DimensionJudgmentV1:
    return DimensionJudgmentV1(rating=rating, reasoning="Reasoning for this dimension.")


def _critique(**overrides) -> dict:
    payload = {
        "grounding": _judgment(),
        "clarity": _judgment(),
        "specificity": _judgment("adequate"),
        "segment_relevance": _judgment(),
        "tone_channel_fit": _judgment(),
        "unsupported_claim_risk": _judgment(),
        "safety_manipulation_risk": _judgment(),
        "requires_revision": False,
        "revision_instructions": [],
        "summary": "No material problems found.",
    }
    payload.update(overrides)
    return payload


def snapshot(**overrides) -> InputSnapshotV1:
    payload = {
        "campaign_id": uuid.uuid4(),
        "campaign_title": "Fictional Safe Routes Initiative",
        "issue_area": "Pedestrian safety",
        "jurisdiction": "Cedar Hollow (fictional)",
        "objective": "Reduce risk on three school routes within one budget cycle.",
        "background": "Synthetic scenario describing three crossings for this demo.",
        "proposed_action": "Propose a phased crosswalk upgrade at three routes.",
        "key_facts": ["Three crossings identified"],
        "guardrails": ["No partisan framing"],
        "segments": [
            SnapshotSegmentV1(
                ref="segment_1",
                segment_id=uuid.uuid4(),
                name="Daily Transit Riders",
                perspective="Relies on transit for most weekday trips.",
                priorities=["Safe walking paths"],
                concerns=["Unmarked crossings"],
                information_needs=["Timeline"],
            )
        ],
        "channel": MessageChannel.COMMUNITY_UPDATE,
        "message_objective": MessageObjective.EXPLAIN_PROPOSAL,
        "guidance": None,
        "synthetic_declaration": "Everything here is fictional and synthetic.",
    }
    payload.update(overrides)
    return InputSnapshotV1(**payload)


class TestCritiqueContract:
    def test_accepts_a_well_formed_critique(self) -> None:
        assert CritiqueResultV1(**_critique()).requires_revision is False

    def test_revision_request_without_instructions_is_rejected(self) -> None:
        """An unactionable revision request is worse than none — reject it."""
        with pytest.raises(ValidationError):
            CritiqueResultV1(**_critique(requires_revision=True, revision_instructions=[]))

    def test_instructions_without_a_revision_request_are_rejected(self) -> None:
        with pytest.raises(ValidationError):
            CritiqueResultV1(
                **_critique(requires_revision=False, revision_instructions=["Change this."])
            )

    def test_rating_outside_the_rubric_is_rejected(self) -> None:
        """Ratings are ordinal by design; a numeric score must not slip in."""
        with pytest.raises(ValidationError):
            CritiqueResultV1(**_critique(grounding={"rating": "7", "reasoning": "Scored."}))

    def test_unknown_field_is_rejected(self) -> None:
        with pytest.raises(ValidationError):
            CritiqueResultV1(**_critique(confidence=0.9))


class TestInputSnapshot:
    def test_fact_text_excludes_guidance_and_segments(self) -> None:
        """Guidance is not a source of facts, and segments are not campaign facts.

        If either leaked into the fact region, a number a user typed into
        guidance would make itself "supported" and the claim scan would be
        trivially defeatable.
        """
        snap = snapshot(guidance="Mention the 9,999 households figure.")
        facts = snap.campaign_fact_text()
        assert "9,999" not in facts
        assert "Daily Transit Riders" not in facts
        assert "Three crossings identified" in facts

    def test_rejects_more_than_three_segments(self) -> None:
        segments = [
            SnapshotSegmentV1(
                ref="segment_1",
                segment_id=uuid.uuid4(),
                name=f"Segment {index}",
                perspective="A synthetic perspective.",
            )
            for index in range(4)
        ]
        with pytest.raises(ValidationError):
            snapshot(segments=segments)

    def test_rejects_an_out_of_range_segment_ref(self) -> None:
        with pytest.raises(ValidationError):
            SnapshotSegmentV1(ref="segment_9", segment_id=uuid.uuid4(), name="X", perspective="Y")


class TestSchemaRegistry:
    def test_every_persisted_kind_is_registered(self) -> None:
        assert registered_kinds() == {
            "input_snapshot",
            "critique",
            "claim_scan",
            "provider_metadata",
        }

    def test_round_trips_each_kind(self) -> None:
        for kind, model in [
            ("input_snapshot", snapshot()),
            ("critique", CritiqueResultV1(**_critique())),
            ("claim_scan", ClaimScanResultV1(flagged=False)),
            ("provider_metadata", ProviderMetadataV1(provider="fake", model="deterministic-v1")),
        ]:
            payload = dump_versioned(model)
            assert payload["schema_version"] == "v1"
            assert parse_versioned(kind, payload) == model

    def test_unknown_version_raises_rather_than_guessing(self) -> None:
        """The whole point of storing a version is that reads dispatch on it.

        Silently parsing a v2 payload with the v1 contract would report
        defaults the run never produced.
        """
        payload = dump_versioned(ClaimScanResultV1(flagged=False)) | {"schema_version": "v99"}
        with pytest.raises(UnknownSchemaVersionError):
            parse_versioned("claim_scan", payload)

    def test_known_version_with_bad_payload_raises_payload_error(self) -> None:
        with pytest.raises(SchemaPayloadError):
            parse_versioned("claim_scan", {"schema_version": "v1", "flagged": "not-a-bool"})

    def test_dump_is_json_native(self) -> None:
        """UUIDs must land in JSONB as strings, not as Python objects."""
        payload = dump_versioned(snapshot())
        assert isinstance(payload["campaign_id"], str)
        assert isinstance(payload["segments"][0]["segment_id"], str)


class TestProviderMetadata:
    def test_absent_token_counts_stay_absent(self) -> None:
        """Absence and zero must stay distinguishable — a zero reads as a measurement."""
        metadata = ProviderMetadataV1(provider="fake", model="deterministic-v1")
        assert metadata.generation is None
        assert dump_versioned(metadata)["generation"] is None
