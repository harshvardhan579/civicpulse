/**
 * Presentation helpers for the Message Studio.
 *
 * Every stage state here is *derived from persisted run and variant data* —
 * nothing is fabricated. The backend returns no per-stage timestamps and the
 * POST is synchronous, so the UI must never imply it watched the workflow run.
 * It reports what the stored trace says happened, after the fact.
 */

export const CHANNEL_LABELS = {
  community_update: 'Community update',
  flyer_blurb: 'Flyer blurb',
  faq_answer: 'FAQ answer',
}

export const OBJECTIVE_LABELS = {
  explain_proposal: 'Explain the proposal',
  invite_feedback: 'Invite feedback',
  answer_common_question: 'Answer a common question',
}

export const RUN_STATUS_PRESENTATION = {
  running: { label: 'Running', tone: 'neutral' },
  succeeded: { label: 'Succeeded', tone: 'positive' },
  partial: { label: 'Partial', tone: 'caution' },
  failed: { label: 'Failed', tone: 'caution' },
}

export const WORKFLOW_STATUS_LABELS = {
  generated: 'Generated',
  critiqued: 'Critiqued',
  revised: 'Revised',
}

export const REVIEW_STATUS_PRESENTATION = {
  pending: { label: 'Awaiting review', tone: 'neutral' },
  approved: { label: 'Approved', tone: 'positive' },
  rejected: { label: 'Rejected', tone: 'caution' },
}

/** The seven critique dimensions, in the order the backend contract defines them. */
export const CRITIQUE_DIMENSIONS = [
  { key: 'grounding', label: 'Grounding' },
  { key: 'clarity', label: 'Clarity' },
  { key: 'specificity', label: 'Specificity' },
  { key: 'segment_relevance', label: 'Segment relevance' },
  { key: 'tone_channel_fit', label: 'Tone & channel fit' },
  { key: 'unsupported_claim_risk', label: 'Unsupported-claim risk' },
  { key: 'safety_manipulation_risk', label: 'Safety & manipulation risk' },
]

export const RATING_PRESENTATION = {
  strong: { label: 'Strong', tone: 'positive' },
  adequate: { label: 'Adequate', tone: 'neutral' },
  weak: { label: 'Weak', tone: 'caution' },
}

/**
 * Text a reviewer acts on, mirroring the backend's derivation exactly:
 * `human_edited_text ?? revised_text ?? original_text`.
 */
export function finalText(variant) {
  return variant.human_edited_text || variant.revised_text || variant.original_text
}

/** Group variants by their snapshotted segment name, preserving API order. */
export function groupBySegment(variants = []) {
  const groups = new Map()
  for (const variant of variants) {
    const key = variant.segment_name_snapshot
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(variant)
  }
  return [...groups.entries()].map(([segmentName, items]) => ({ segmentName, variants: items }))
}

/**
 * Derive the five workflow stages from stored data.
 *
 * `state` is one of: complete | skipped | partial | failed | pending | waiting.
 * `detail` is short factual text — never a fabricated timestamp — and is
 * **null when the state word already says everything there is to say**. The
 * renderer prints `state · detail`, so a detail that restates its own state
 * produced "Not reached · Not reached" and "Did not complete · Stage did not
 * complete". A detail earns its place only by adding a fact the state does
 * not carry, such as a count.
 */
export function deriveStages(run) {
  const variants = run?.variants ?? []
  const status = run?.status
  const total = variants.length
  const critiqued = variants.filter((variant) => variant.critique).length
  const revisionRequested = variants.filter((variant) => variant.revision_requested).length
  const revised = variants.filter((variant) => variant.revised_text).length
  const flaggedOriginals = variants.filter(
    (variant) => variant.original_claim_scan?.flagged,
  ).length
  const reviewed = variants.filter((variant) => variant.review_status !== 'pending').length

  const generation =
    total > 0
      ? { state: 'complete', detail: `${total} variant${total === 1 ? '' : 's'} generated` }
      : {
          state: status === 'running' ? 'pending' : 'failed',
          // A running run's "not finished" is already carried by the status
          // chip and the header's Finished fact; repeating it here says
          // nothing new beside "Not reached".
          detail: status === 'running' ? null : 'No variants produced',
        }

  let critique
  if (critiqued === total && total > 0) {
    critique = { state: 'complete', detail: `${critiqued} critiqued across 7 dimensions` }
  } else if (critiqued > 0) {
    critique = { state: 'partial', detail: `${critiqued} of ${total} critiqued` }
  } else {
    critique = { state: total > 0 ? 'failed' : 'pending', detail: null }
  }

  const claimCheck =
    critiqued > 0 || total > 0
      ? {
          state: 'complete',
          detail:
            flaggedOriginals > 0
              ? `${flaggedOriginals} variant${flaggedOriginals === 1 ? '' : 's'} with values absent from the brief`
              : 'No unsupported digit-based values detected',
        }
      : { state: 'pending', detail: null }

  let revision
  if (revisionRequested === 0 && critiqued === total && total > 0) {
    revision = { state: 'skipped', detail: 'No variant required revision' }
  } else if (revised > 0 && revised === revisionRequested) {
    revision = {
      state: 'complete',
      detail: `${revised} revised once${revisionRequested === total ? '' : ` of ${total}`}`,
    }
  } else if (revisionRequested > 0 && revised === 0) {
    revision = {
      state: 'failed',
      // The count is the fact worth keeping; the tail merely restated "failed".
      detail: `revision was requested for ${revisionRequested} variant${revisionRequested === 1 ? '' : 's'}`,
    }
  } else if (revisionRequested > 0) {
    revision = { state: 'partial', detail: `${revised} of ${revisionRequested} revised` }
  } else {
    revision = { state: 'pending', detail: null }
  }

  const review =
    total === 0
      ? { state: 'pending', detail: 'Nothing to review' }
      : reviewed === total
        ? { state: 'complete', detail: `${reviewed} of ${total} reviewed` }
        : { state: 'waiting', detail: `${total - reviewed} awaiting review` }

  return [
    { key: 'generation', label: 'Generation', ...generation },
    { key: 'critique', label: 'AI critique', ...critique },
    { key: 'claim_check', label: 'Deterministic claim check', ...claimCheck },
    { key: 'revision', label: 'Bounded revision', ...revision },
    { key: 'review', label: 'Human review', ...review },
  ]
}

/**
 * How much human review is outstanding, derived from stored review states.
 *
 * Never claims approval the data does not carry: a run with no variants has
 * nothing to review, and a pending variant is reported as pending rather than
 * folded into a percentage.
 */
export function reviewProgress(run) {
  const variants = run?.variants ?? []
  const total = variants.length
  const approved = variants.filter((variant) => variant.review_status === 'approved').length
  const rejected = variants.filter((variant) => variant.review_status === 'rejected').length
  const pending = total - approved - rejected

  if (total === 0) return { total, approved, rejected, pending, label: 'Nothing to review' }
  if (pending === total) return { total, approved, rejected, pending, label: `${total} awaiting` }
  if (pending === 0) {
    return { total, approved, rejected, pending, label: `${approved} approved · ${rejected} rejected` }
  }
  return { total, approved, rejected, pending, label: `${pending} of ${total} awaiting` }
}

/**
 * Whether the bounded revision pass actually ran, in one phrase.
 *
 * `revision_requested` is nullable — it is `null` when the critique stage never
 * produced a decision — so "no revision was requested" and "no decision was
 * recorded" are kept distinct rather than both reading as "none needed".
 */
export function revisionSummary(run) {
  const variants = run?.variants ?? []
  if (variants.length === 0) return 'Not reached'

  const decided = variants.filter((variant) => variant.revision_requested !== null).length
  if (decided === 0) return 'No decision recorded'

  const requested = variants.filter((variant) => variant.revision_requested === true).length
  if (requested === 0) return 'None required'

  const revised = variants.filter((variant) => variant.revised_text).length
  if (revised === requested) return `${revised} revised once`
  return `${revised} of ${requested} revised`
}

/** Total tokens across the run, or null when the provider reported none. */
export function totalTokens(run) {
  const total = run?.provider_metadata?.total?.total_tokens
  return typeof total === 'number' ? total : null
}

/** Retry is offered for failed, partial, and stale running runs. */
export function canRetry(run) {
  if (!run) return false
  if (run.status === 'failed' || run.status === 'partial') return true
  return run.status === 'running' && run.is_stale === true
}
