"""The bounded Message Studio workflow.

``generate → critique → at most one revision → finalize``

This module is **pure**. It accepts a resolved ``InputSnapshotV1`` and a
provider, performs no ORM work, and never accepts a ``Session``. That is what
makes "no database transaction is open across a provider call" structurally
true rather than a convention someone has to remember — there is no session
here to leave open.

It is also **acyclic**. ``MAX_REVISION_PASSES`` is a constant and there is no
loop over passes: the revision stage appears exactly once in the source, so the
bound cannot drift the way a counter could.

Partial progress survives a later failure. If critique fails, the generated
variants are still returned and the run is recorded as ``partial`` — losing
completed work because a subsequent stage failed would be both wasteful and
misleading about what the provider actually produced.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from uuid import UUID

from app.ai.claim_scan import scan_text
from app.ai.contracts import (
    ClaimScanResultV1,
    CritiqueBatchV1,
    CritiqueResultV1,
    GenerationBatchV1,
    InputSnapshotV1,
    ProviderMetadataV1,
    RevisionBatchV1,
    StageUsageV1,
)
from app.ai.provider import (
    CritiqueRequest,
    GenerationRequest,
    MessageProvider,
    ProviderError,
    ProviderOutputError,
    RevisionRequest,
    RevisionTarget,
    expected_variant_refs,
    resolve_variant_reference,
)
from app.ai.versions import MAX_REVISION_PASSES, PROMPT_VERSION, SCHEMA_VERSION
from app.models.enums import MessageRunStatus, VariantWorkflowStatus

__all__ = ["MAX_REVISION_PASSES", "VariantDraft", "WorkflowResult", "run_message_workflow"]


@dataclass
class VariantDraft:
    """One variant's complete trace, ready for the service layer to persist."""

    segment_id: UUID
    segment_name: str
    variant_index: int
    workflow_status: VariantWorkflowStatus
    original_text: str
    original_rationale: str
    original_claim_scan: ClaimScanResultV1
    critique: CritiqueResultV1 | None = None
    revision_requested: bool | None = None
    revision_reason: str | None = None
    revised_text: str | None = None
    revised_claim_scan: ClaimScanResultV1 | None = None


@dataclass
class WorkflowResult:
    """Outcome of one workflow execution, including partial outcomes."""

    status: MessageRunStatus
    drafts: list[VariantDraft] = field(default_factory=list)
    provider_metadata: ProviderMetadataV1 | None = None
    error_code: str | None = None
    error_message: str | None = None
    provider_call_count: int = 0


def _validate_reference_set(returned: list[str], expected: list[str], stage: str) -> None:
    """Require the returned reference set to be exactly the requested one.

    Rejects unknown, duplicated, missing, and miscounted references. The model
    never receives a UUID, so this is the gate that decides whether its output
    is allowed to become an identity at all.
    """
    if len(returned) != len(set(returned)):
        raise ProviderOutputError(f"{stage} returned duplicate variant references.")
    if set(returned) != set(expected):
        raise ProviderOutputError(
            f"{stage} returned a reference set that does not match the request "
            f"({len(returned)} returned, {len(expected)} expected)."
        )


def _totals(stages: list[StageUsageV1]) -> StageUsageV1 | None:
    """Sum the stages that reported a figure; absent stays absent, never zero."""
    if not stages:
        return None

    def total(attribute: str) -> int | None:
        values = [getattr(stage, attribute) for stage in stages]
        present = [value for value in values if value is not None]
        return sum(present) if present else None

    return StageUsageV1(
        input_tokens=total("input_tokens"),
        output_tokens=total("output_tokens"),
        total_tokens=total("total_tokens"),
        latency_ms=total("latency_ms"),
    )


def run_message_workflow(
    snapshot: InputSnapshotV1,
    provider: MessageProvider,
    *,
    variants_per_segment: int,
) -> WorkflowResult:
    """Execute the bounded workflow and return everything worth persisting."""
    fact_text = snapshot.campaign_fact_text()
    expected_refs = expected_variant_refs(len(snapshot.segments), variants_per_segment)

    usage_by_stage: dict[str, StageUsageV1] = {}
    call_count = 0

    def metadata() -> ProviderMetadataV1:
        return ProviderMetadataV1(
            provider=provider.provider_name,
            model=provider.model_name,
            generation=usage_by_stage.get("generation"),
            critique=usage_by_stage.get("critique"),
            revision=usage_by_stage.get("revision"),
            total=_totals(list(usage_by_stage.values())),
            provider_call_count=call_count,
        )

    # --- Stage 1: generation ------------------------------------------------
    # Reference validation and identity mapping live *inside* this boundary, so
    # a mismatched or unknown reference becomes a controlled `invalid_output`
    # failure rather than an exception escaping to the caller.
    drafts_by_ref: dict[str, VariantDraft] = {}
    try:
        # Counted before the call, not after success: a stage that raises still
        # consumed an attempt, and the metadata has to say so.
        call_count += 1
        generation_call = provider.generate_batch(
            GenerationRequest(snapshot=snapshot, variants_per_segment=variants_per_segment)
        )
        usage_by_stage["generation"] = generation_call.usage
        generation: GenerationBatchV1 = generation_call.payload
        _validate_reference_set(
            [variant.variant_ref for variant in generation.variants], expected_refs, "Generation"
        )

        for variant in generation.variants:
            resolved = resolve_variant_reference(snapshot, variant.variant_ref, variant.segment_ref)
            drafts_by_ref[variant.variant_ref] = VariantDraft(
                segment_id=resolved.segment_id,
                segment_name=resolved.segment_name,
                variant_index=resolved.variant_index,
                workflow_status=VariantWorkflowStatus.GENERATED,
                original_text=variant.message_text,
                original_rationale=variant.rationale,
                original_claim_scan=scan_text(variant.message_text, fact_text),
            )
    except ProviderError as exc:
        # Nothing trustworthy was produced, so nothing is kept.
        return WorkflowResult(
            status=MessageRunStatus.FAILED,
            provider_metadata=metadata(),
            error_code=exc.error_code,
            error_message=exc.safe_message,
            provider_call_count=call_count,
        )

    ordered_drafts = [drafts_by_ref[ref] for ref in expected_refs]

    # --- Stage 2: critique --------------------------------------------------
    try:
        call_count += 1
        critique_call = provider.critique_batch(
            CritiqueRequest(snapshot=snapshot, generation=generation)
        )
        usage_by_stage["critique"] = critique_call.usage
        critique_batch: CritiqueBatchV1 = critique_call.payload
        _validate_reference_set(
            [item.variant_ref for item in critique_batch.critiques], expected_refs, "Critique"
        )
    except ProviderError as exc:
        # Generation succeeded: keep it rather than discarding real work.
        return WorkflowResult(
            status=MessageRunStatus.PARTIAL,
            drafts=ordered_drafts,
            provider_metadata=metadata(),
            error_code=exc.error_code,
            error_message=exc.safe_message,
            provider_call_count=call_count,
        )

    targets: list[RevisionTarget] = []
    for item in critique_batch.critiques:
        draft = drafts_by_ref[item.variant_ref]
        draft.critique = item.critique
        draft.workflow_status = VariantWorkflowStatus.CRITIQUED

        scan_flagged = draft.original_claim_scan.flagged
        # The deterministic scan outranks the critic: a number the brief does
        # not contain forces a revision even when the model saw no problem.
        draft.revision_requested = item.critique.requires_revision or scan_flagged

        if not draft.revision_requested:
            draft.revision_reason = "No revision: the critic found no material problems."
            continue

        reasons: list[str] = []
        if item.critique.requires_revision:
            reasons.append("critic requested revision")
        if scan_flagged:
            values = ", ".join(finding.raw for finding in draft.original_claim_scan.findings)
            reasons.append(f"unsupported numeric/date claim ({values})")
        draft.revision_reason = "Revision requested: " + "; ".join(reasons) + "."

        targets.append(
            RevisionTarget(
                variant_ref=item.variant_ref,
                current_text=draft.original_text,
                revision_instructions=list(item.critique.revision_instructions),
                unsupported_claim_notes=[
                    finding.raw for finding in draft.original_claim_scan.findings
                ],
            )
        )

    if not targets:
        return WorkflowResult(
            status=MessageRunStatus.SUCCEEDED,
            drafts=ordered_drafts,
            provider_metadata=metadata(),
            provider_call_count=call_count,
        )

    # --- Stage 3: the single revision pass ----------------------------------
    # Appears exactly once in this module. There is no loop over passes, so
    # MAX_REVISION_PASSES cannot be exceeded by any code path here; a test
    # pins the constant and counts the provider's actual invocations.
    try:
        call_count += 1
        revision_call = provider.revise_batch(RevisionRequest(snapshot=snapshot, targets=targets))
        usage_by_stage["revision"] = revision_call.usage
        revision_batch: RevisionBatchV1 = revision_call.payload
        _validate_reference_set(
            [item.variant_ref for item in revision_batch.revisions],
            [target.variant_ref for target in targets],
            "Revision",
        )
    except ProviderError as exc:
        # Originals and critiques are real work; keep them and report partial.
        return WorkflowResult(
            status=MessageRunStatus.PARTIAL,
            drafts=ordered_drafts,
            provider_metadata=metadata(),
            error_code=exc.error_code,
            error_message=exc.safe_message,
            provider_call_count=call_count,
        )

    for item in revision_batch.revisions:
        draft = drafts_by_ref[item.variant_ref]
        draft.revised_text = item.revised_text
        draft.workflow_status = VariantWorkflowStatus.REVISED
        # Scan the revision too, and keep both results. If the revision still
        # carries a flag it is preserved for human review — the workflow does
        # not revise again and never calls the output grounded.
        draft.revised_claim_scan = scan_text(item.revised_text, fact_text)

    return WorkflowResult(
        status=MessageRunStatus.SUCCEEDED,
        drafts=ordered_drafts,
        provider_metadata=metadata(),
        provider_call_count=call_count,
    )


def workflow_versions() -> tuple[str, str]:
    """The prompt and schema versions this workflow records on a run."""
    return PROMPT_VERSION, SCHEMA_VERSION
