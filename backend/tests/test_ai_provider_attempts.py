"""Provider attempt accounting, SDK retry policy, and fake-provider robustness.

``provider_call_count`` is a billing-adjacent number: if it undercounts, a cost
estimate built on it is wrong. These tests pin every path.
"""

from __future__ import annotations

import uuid

import pytest

from app.ai.contracts import (
    CritiqueBatchV1,
    GenerationBatchV1,
    InputSnapshotV1,
    ProviderMetadataV1,
    SnapshotSegmentV1,
)
from app.ai.fake_provider import FakeMessageProvider
from app.ai.provider import ProviderCall
from app.ai.workflow import run_message_workflow
from app.models.enums import MessageRunStatus

MAX_TITLE = 140
MAX_ISSUE_AREA = 100
MAX_JURISDICTION = 140
MAX_OBJECTIVE = 800
MAX_BACKGROUND = 3000
MAX_ACTION = 3000
MAX_SEGMENT_NAME = 120
MAX_PERSPECTIVE = 1000


def snapshot(segment_count: int = 2, **overrides) -> InputSnapshotV1:
    payload = {
        "campaign_id": uuid.uuid4(),
        "campaign_title": "Fictional Attempt Probe",
        "issue_area": "Pedestrian safety",
        "jurisdiction": "Cedar Hollow (fictional)",
        "objective": "Reduce risk on three school routes within one budget cycle.",
        "background": "Synthetic scenario describing three crossings for this demo.",
        "proposed_action": "Propose a phased crosswalk upgrade at three routes.",
        "key_facts": ["Three crossings identified"],
        "guardrails": ["No partisan framing"],
        "segments": [
            SnapshotSegmentV1(
                ref=f"segment_{index}",
                segment_id=uuid.uuid4(),
                name=f"Synthetic Segment {index}",
                perspective=f"A synthetic perspective number {index} for this demo.",
                priorities=[f"Priority {index}"],
                concerns=[f"Concern {index}"],
            )
            for index in range(1, segment_count + 1)
        ],
        "channel": "community_update",
        "message_objective": "explain_proposal",
        "guidance": None,
        "synthetic_declaration": "Everything here is fictional and synthetic.",
    }
    payload.update(overrides)
    return InputSnapshotV1(**payload)


class _CleanProvider(FakeMessageProvider):
    """Produces output the critic and the scan both accept, so no revision runs."""

    def generate_batch(self, request):
        call = super().generate_batch(request)
        clean = [
            variant.model_copy(
                update={
                    "message_text": (
                        "Community update: the proposed action is described in the stored "
                        "brief, and no figure appears here beyond it, in a synthetic "
                        "scenario built for demonstration purposes."
                    )
                }
            )
            for variant in call.payload.variants
        ]
        return ProviderCall(payload=GenerationBatchV1(variants=clean), usage=call.usage)

    def critique_batch(self, request):
        call = super().critique_batch(request)
        cleaned = [
            item.model_copy(
                update={
                    "critique": item.critique.model_copy(
                        update={"requires_revision": False, "revision_instructions": []}
                    )
                }
            )
            for item in call.payload.critiques
        ]
        return ProviderCall(payload=CritiqueBatchV1(critiques=cleaned), usage=call.usage)


class TestAttemptCounts:
    @pytest.mark.parametrize(
        ("provider_factory", "expected_count", "expected_status", "description"),
        [
            (
                lambda: FakeMessageProvider(fail_stage="generate"),
                1,
                MessageRunStatus.FAILED,
                "generation fails",
            ),
            (
                lambda: FakeMessageProvider(fail_stage="critique"),
                2,
                MessageRunStatus.PARTIAL,
                "critique fails",
            ),
            (
                lambda: FakeMessageProvider(fail_stage="revise"),
                3,
                MessageRunStatus.PARTIAL,
                "revision fails",
            ),
            (_CleanProvider, 2, MessageRunStatus.SUCCEEDED, "clean, no revision needed"),
            (FakeMessageProvider, 3, MessageRunStatus.SUCCEEDED, "successful revision"),
        ],
    )
    def test_every_path_reports_its_true_attempt_count(
        self, provider_factory, expected_count: int, expected_status, description: str
    ) -> None:
        """Counted before invocation: a stage that raises still consumed an attempt."""
        provider = provider_factory()
        result = run_message_workflow(snapshot(), provider, variants_per_segment=2)

        assert result.status is expected_status, description
        assert result.provider_call_count == expected_count, description
        assert result.provider_metadata.provider_call_count == expected_count, description
        assert len(provider.call_log) == expected_count, description

    def test_a_failed_stage_reports_no_fabricated_usage(self) -> None:
        result = run_message_workflow(
            snapshot(), FakeMessageProvider(fail_stage="critique"), variants_per_segment=2
        )
        metadata = result.provider_metadata
        assert metadata.generation is not None
        # Absent, not zeroed — a fabricated 0 is indistinguishable from a real one.
        assert metadata.critique is None
        assert metadata.revision is None

    def test_the_contract_refuses_an_impossible_attempt_count(self) -> None:
        with pytest.raises(ValueError):
            ProviderMetadataV1(provider="fake", model="x", provider_call_count=4)

    def test_the_contract_refuses_negative_usage(self) -> None:
        from app.ai.contracts import StageUsageV1

        with pytest.raises(ValueError):
            StageUsageV1(input_tokens=-1)
        with pytest.raises(ValueError):
            StageUsageV1(latency_ms=-5)


class TestSdkRetryPolicy:
    def test_the_live_provider_disables_sdk_level_retries(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """max_retries=0, captured without any network call.

        With SDK retries on, one logical stage could become several billed HTTP
        requests and provider_call_count would understate what happened.
        """
        captured: dict[str, object] = {}

        class FakeChatOpenAI:
            def __init__(self, **kwargs):
                captured.update(kwargs)

            def with_structured_output(self, *args, **kwargs):  # pragma: no cover - unused
                raise AssertionError("no model call should occur in this test")

        from app.ai import langchain_provider
        from app.core.config import Settings

        monkeypatch.setattr(langchain_provider, "ChatOpenAI", FakeChatOpenAI)
        settings = Settings(
            LLM_PROVIDER="openai",
            OPENAI_API_KEY="test-key-not-real",
            LLM_MODEL="gpt-4o-mini",
        )

        provider = langchain_provider.LangChainMessageProvider(settings)

        assert captured["max_retries"] == 0
        assert captured["model"] == "gpt-4o-mini"
        assert provider.model_name == "gpt-4o-mini"
        assert provider.provider_name == "openai"


class TestFakeProviderRobustness:
    def test_maximum_valid_phase_1_input_still_produces_valid_output(self) -> None:
        """Every Phase 1 field at its maximum length, three segments, two variants.

        Composed output must still satisfy MessageText (40-1200) and Rationale
        (20-600), which is only true because snippets are clipped first.
        """
        maximal = snapshot(
            segment_count=3,
            campaign_title="T" * MAX_TITLE,
            issue_area="I" * MAX_ISSUE_AREA,
            jurisdiction="J" * MAX_JURISDICTION,
            objective="O" * MAX_OBJECTIVE,
            background="B" * MAX_BACKGROUND,
            proposed_action="A" * MAX_ACTION,
            segments=[
                SnapshotSegmentV1(
                    ref=f"segment_{index}",
                    segment_id=uuid.uuid4(),
                    name=f"{index}" + "N" * (MAX_SEGMENT_NAME - 1),
                    perspective="P" * MAX_PERSPECTIVE,
                    priorities=["Y" * 400],
                    concerns=["C" * 400],
                    information_needs=["Z" * 400],
                )
                for index in range(1, 4)
            ],
        )

        result = run_message_workflow(maximal, FakeMessageProvider(), variants_per_segment=2)

        assert result.status is MessageRunStatus.SUCCEEDED
        assert len(result.drafts) == 6
        for draft in result.drafts:
            assert 40 <= len(draft.original_text) <= 1200
            assert 20 <= len(draft.original_rationale) <= 600
            if draft.revised_text:
                assert 40 <= len(draft.revised_text) <= 1200

    def test_the_seeded_unsupported_values_are_genuinely_absent_from_the_brief(self) -> None:
        """If the brief already contains 8,400 and 18, the fake must pick others.

        Otherwise it would assert a figure is unsupported while the
        deterministic scan correctly finds it in the facts — the fake would be
        lying about its own seeded defect.
        """
        collide = snapshot(
            key_facts=["The brief already cites 8,400 residents", "and an 18 month timeline"],
        )

        result = run_message_workflow(collide, FakeMessageProvider(), variants_per_segment=2)

        assert result.status is MessageRunStatus.SUCCEEDED
        flagged = [draft for draft in result.drafts if draft.original_claim_scan.flagged]
        assert flagged, "the fake must still seed a genuinely unsupported value"
        for draft in flagged:
            raw_values = {finding.raw for finding in draft.original_claim_scan.findings}
            assert "8,400" not in raw_values
            assert "18" not in raw_values

    def test_output_remains_segment_specific_and_deterministic(self) -> None:
        first = run_message_workflow(
            snapshot(segment_count=3), FakeMessageProvider(), variants_per_segment=2
        )
        second = run_message_workflow(
            snapshot(segment_count=3), FakeMessageProvider(), variants_per_segment=2
        )

        by_segment: dict[str, set[str]] = {}
        for draft in first.drafts:
            by_segment.setdefault(draft.segment_name, set()).add(draft.original_text)
        assert len(by_segment) == 3

        # Determinism across independent constructions of the same inputs.
        assert [d.original_text for d in first.drafts] == [d.original_text for d in second.drafts]

    def test_a_normal_run_keeps_both_a_clean_and_a_revision_path(self) -> None:
        result = run_message_workflow(snapshot(), FakeMessageProvider(), variants_per_segment=2)
        statuses = {draft.workflow_status.value for draft in result.drafts}
        assert statuses == {"critiqued", "revised"}
