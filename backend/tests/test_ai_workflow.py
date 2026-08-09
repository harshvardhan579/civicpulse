"""Tests for the pure bounded workflow.

No database and no network: the workflow accepts a snapshot and a provider and
returns a result object. That it takes no session is itself asserted here — it
is the structural reason a transaction can never be open across a model call.
"""

from __future__ import annotations

import inspect
import uuid

import pytest

from app.ai.contracts import (
    CritiqueBatchV1,
    GenerationBatchV1,
    RevisionBatchV1,
)
from app.ai.fake_provider import FakeMessageProvider
from app.ai.provider import ProviderCall
from app.ai.versions import MAX_PROVIDER_CALLS, MAX_REVISION_PASSES
from app.ai.workflow import run_message_workflow
from app.models.enums import MessageRunStatus, VariantWorkflowStatus
from tests.test_ai_contracts import snapshot

from app.ai.contracts import SnapshotSegmentV1  # isort: skip


def two_segment_snapshot():
    return snapshot(
        segments=[
            SnapshotSegmentV1(
                ref="segment_1",
                segment_id=uuid.uuid4(),
                name="Daily Transit Riders",
                perspective="Relies on transit for most weekday trips.",
                priorities=["Safe walking paths"],
                concerns=["Unmarked crossings"],
            ),
            SnapshotSegmentV1(
                ref="segment_2",
                segment_id=uuid.uuid4(),
                name="School-Route Partners",
                perspective="Coordinates safe walking routes for students.",
                priorities=["Crossing supervision"],
                concerns=["Signal timing"],
            ),
        ]
    )


class TestBoundedness:
    def test_revision_pass_bound_is_one(self) -> None:
        assert MAX_REVISION_PASSES == 1

    def test_workflow_never_accepts_a_database_session(self) -> None:
        """The structural guarantee behind "no transaction across a model call".

        If a session could be passed in, a future change could hold one open
        across the provider call. It cannot, because there is no parameter.
        """
        parameters = inspect.signature(run_message_workflow).parameters
        assert not any("session" in name or name == "db" for name in parameters)

    def test_a_full_run_makes_exactly_three_provider_calls(self) -> None:
        provider = FakeMessageProvider()
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert provider.call_log == ["generate", "critique", "revise"]
        assert result.provider_call_count == 3 == MAX_PROVIDER_CALLS

    def test_revision_is_invoked_at_most_once(self) -> None:
        provider = FakeMessageProvider()
        run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert provider.call_log.count("revise") == 1

    def test_a_clean_batch_skips_the_revision_call_entirely(self) -> None:
        """Nothing flagged means two calls, not three."""

        class AlwaysCleanProvider(FakeMessageProvider):
            def critique_batch(self, request):
                call = super().critique_batch(request)
                cleaned = []
                for item in call.payload.critiques:
                    critique = item.critique.model_copy(
                        update={"requires_revision": False, "revision_instructions": []}
                    )
                    cleaned.append(item.model_copy(update={"critique": critique}))
                return ProviderCall(payload=CritiqueBatchV1(critiques=cleaned), usage=call.usage)

            def generate_batch(self, request):
                call = super().generate_batch(request)
                # Strip the seeded unsupported figure so the deterministic scan
                # does not force a revision of its own.
                clean = [
                    variant.model_copy(
                        update={
                            "message_text": (
                                "Community update: the proposed action is described in the "
                                "brief and no figures appear here beyond it, in a synthetic "
                                "scenario for demonstration."
                            )
                        }
                    )
                    for variant in call.payload.variants
                ]
                return ProviderCall(payload=GenerationBatchV1(variants=clean), usage=call.usage)

        provider = AlwaysCleanProvider()
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert provider.call_log == ["generate", "critique"]
        assert result.status is MessageRunStatus.SUCCEEDED
        assert all(
            draft.workflow_status is VariantWorkflowStatus.CRITIQUED for draft in result.drafts
        )


class TestTraceIntegrity:
    def test_original_text_is_never_overwritten_by_a_revision(self) -> None:
        result = run_message_workflow(
            two_segment_snapshot(), FakeMessageProvider(), variants_per_segment=2
        )
        revised = [d for d in result.drafts if d.workflow_status is VariantWorkflowStatus.REVISED]
        assert revised, "the fake provider is expected to flag at least one variant"
        for draft in revised:
            assert draft.original_text
            assert draft.revised_text
            assert draft.original_text != draft.revised_text

    def test_both_claim_scans_are_recorded_for_a_revised_variant(self) -> None:
        result = run_message_workflow(
            two_segment_snapshot(), FakeMessageProvider(), variants_per_segment=2
        )
        for draft in result.drafts:
            assert draft.original_claim_scan is not None
            if draft.workflow_status is VariantWorkflowStatus.REVISED:
                assert draft.revised_claim_scan is not None
            else:
                assert draft.revised_claim_scan is None

    def test_no_revision_records_its_reason(self) -> None:
        result = run_message_workflow(
            two_segment_snapshot(), FakeMessageProvider(), variants_per_segment=2
        )
        skipped = [d for d in result.drafts if d.revision_requested is False]
        assert skipped
        for draft in skipped:
            assert draft.revision_reason
            assert "No revision" in draft.revision_reason

    def test_deterministic_scan_forces_revision_over_a_clean_critique(self) -> None:
        """The scan outranks the critic.

        A number absent from the brief must trigger the revision batch even
        when the model reports no material problem — otherwise the guarantee
        would only be as good as the model's own judgment.
        """

        class CriticSeesNoProblem(FakeMessageProvider):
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

        provider = CriticSeesNoProblem()
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)

        forced = [d for d in result.drafts if d.original_claim_scan.flagged]
        assert forced, "the fake seeds an unsupported figure in variant 2"
        for draft in forced:
            assert draft.revision_requested is True
            assert "unsupported numeric/date claim" in (draft.revision_reason or "")
        assert "revise" in provider.call_log

    def test_a_still_flagged_revision_is_preserved_and_not_revised_again(self) -> None:
        """One pass only. A revision that still carries a flag keeps the flag."""

        class RevisionStillUnsupported(FakeMessageProvider):
            def revise_batch(self, request):
                call = super().revise_batch(request)
                still_bad = [
                    revision.model_copy(
                        update={
                            "revised_text": (
                                "Community update: the plan still mentions 8,400 residents "
                                "and a 2031 completion date, which the brief does not contain."
                            )
                        }
                    )
                    for revision in call.payload.revisions
                ]
                return ProviderCall(payload=RevisionBatchV1(revisions=still_bad), usage=call.usage)

        provider = RevisionStillUnsupported()
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)

        assert provider.call_log.count("revise") == 1
        revised = [d for d in result.drafts if d.workflow_status is VariantWorkflowStatus.REVISED]
        assert revised
        for draft in revised:
            assert draft.revised_claim_scan is not None
            assert draft.revised_claim_scan.flagged is True


class TestReferenceValidation:
    @pytest.mark.parametrize(
        ("mutation", "description"),
        [
            ("drop", "a missing reference"),
            ("extra", "an unknown reference"),
            ("duplicate", "a duplicated reference"),
        ],
    )
    def test_a_bad_generation_reference_set_fails_the_run(
        self, mutation: str, description: str
    ) -> None:
        """The model never sees a UUID; this is the gate before one is assigned."""

        class BadRefs(FakeMessageProvider):
            def generate_batch(self, request):
                call = super().generate_batch(request)
                variants = list(call.payload.variants)
                if mutation == "drop":
                    variants = variants[:-1]
                elif mutation == "extra":
                    variants[-1] = variants[-1].model_copy(update={"variant_ref": "variant_3_1"})
                elif mutation == "duplicate":
                    variants[-1] = variants[-1].model_copy(
                        update={"variant_ref": variants[0].variant_ref}
                    )
                return ProviderCall(payload=GenerationBatchV1(variants=variants), usage=call.usage)

        result = run_message_workflow(two_segment_snapshot(), BadRefs(), variants_per_segment=2)
        assert result.status is MessageRunStatus.FAILED, description
        assert result.error_code == "invalid_output"
        assert result.drafts == []

    def test_an_unknown_segment_ref_fails_the_run_without_escaping(self) -> None:
        """A bad segment reference must be a controlled failure, not an exception.

        This previously let ``ProviderOutputError`` escape the workflow, which
        would have surfaced as an unhandled 500 and left the run stuck in
        ``running`` with no terminal state.
        """

        class UnknownSegmentRef(FakeMessageProvider):
            def generate_batch(self, request):
                call = super().generate_batch(request)
                variants = [
                    variant.model_copy(update={"segment_ref": "segment_3"})
                    for variant in call.payload.variants
                ]
                return ProviderCall(payload=GenerationBatchV1(variants=variants), usage=call.usage)

        result = run_message_workflow(
            two_segment_snapshot(), UnknownSegmentRef(), variants_per_segment=2
        )
        assert result.status is MessageRunStatus.FAILED
        assert result.error_code == "invalid_output"
        assert result.drafts == []
        assert result.provider_call_count == 1

    def test_a_swapped_segment_ref_fails_the_run(self) -> None:
        """The defect this pass exists to fix.

        ``variant_1_1`` paired with ``segment_2`` satisfies a set-level
        reference check, but attaches one segment's message to another
        segment's identity — a message about the wrong audience, persisted and
        indistinguishable from a correct one.
        """

        class SwappedSegmentRefs(FakeMessageProvider):
            def generate_batch(self, request):
                call = super().generate_batch(request)
                swap = {"segment_1": "segment_2", "segment_2": "segment_1"}
                variants = [
                    variant.model_copy(update={"segment_ref": swap[variant.segment_ref]})
                    for variant in call.payload.variants
                ]
                return ProviderCall(payload=GenerationBatchV1(variants=variants), usage=call.usage)

        result = run_message_workflow(
            two_segment_snapshot(), SwappedSegmentRefs(), variants_per_segment=2
        )
        assert result.status is MessageRunStatus.FAILED
        assert result.error_code == "invalid_output"
        assert result.drafts == []

    def test_a_correct_mapping_uses_the_trusted_snapshot_identity(self) -> None:
        """Identity always comes from the snapshot, never from provider output."""
        snapshot_value = two_segment_snapshot()
        result = run_message_workflow(snapshot_value, FakeMessageProvider(), variants_per_segment=2)
        by_name = {segment.name: segment for segment in snapshot_value.segments}
        assert len(by_name) == len(snapshot_value.segments)
        for draft in result.drafts:
            expected = by_name[draft.segment_name]
            assert draft.segment_id == expected.segment_id


class TestPartialOutcomes:
    def test_generation_failure_produces_failed_with_no_drafts(self) -> None:
        provider = FakeMessageProvider(fail_stage="generate")
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert result.status is MessageRunStatus.FAILED
        assert result.error_code == "provider_error"
        assert result.drafts == []

    def test_critique_failure_keeps_the_generated_variants(self) -> None:
        """Discarding completed work because a later stage failed would be
        both wasteful and misleading about what the provider produced."""
        provider = FakeMessageProvider(fail_stage="critique")
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert result.status is MessageRunStatus.PARTIAL
        assert len(result.drafts) == 4
        assert all(
            draft.workflow_status is VariantWorkflowStatus.GENERATED for draft in result.drafts
        )
        assert all(draft.critique is None for draft in result.drafts)

    def test_revision_failure_keeps_originals_and_critiques(self) -> None:
        provider = FakeMessageProvider(fail_stage="revise")
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert result.status is MessageRunStatus.PARTIAL
        assert len(result.drafts) == 4
        assert all(
            draft.workflow_status is VariantWorkflowStatus.CRITIQUED for draft in result.drafts
        )
        assert all(draft.revised_text is None for draft in result.drafts)

    def test_timeout_is_reported_with_its_own_error_code(self) -> None:
        provider = FakeMessageProvider(fail_stage="generate", failure_mode="timeout")
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        assert result.error_code == "provider_timeout"

    def test_partial_metadata_covers_only_the_stages_that_ran(self) -> None:
        provider = FakeMessageProvider(fail_stage="critique")
        result = run_message_workflow(two_segment_snapshot(), provider, variants_per_segment=2)
        metadata = result.provider_metadata
        assert metadata is not None
        assert metadata.generation is not None
        assert metadata.critique is None
        assert metadata.revision is None


class TestDeterminism:
    def test_identical_inputs_produce_identical_output(self) -> None:
        """SHA-256, not hash(): a salted hash would differ per process."""
        snap = two_segment_snapshot()
        first = run_message_workflow(snap, FakeMessageProvider(), variants_per_segment=2)
        second = run_message_workflow(snap, FakeMessageProvider(), variants_per_segment=2)
        assert [d.original_text for d in first.drafts] == [d.original_text for d in second.drafts]

    def test_different_segments_receive_different_text(self) -> None:
        """Segment targeting has to be real, not decorative."""
        result = run_message_workflow(
            two_segment_snapshot(), FakeMessageProvider(), variants_per_segment=2
        )
        by_segment: dict[str, set[str]] = {}
        for draft in result.drafts:
            by_segment.setdefault(draft.segment_name, set()).add(draft.original_text)
        assert len(by_segment) == 2
        first, second = by_segment.values()
        assert first.isdisjoint(second)
