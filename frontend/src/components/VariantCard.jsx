import { Pencil } from 'lucide-react'

import Chip from './Chip'
import ClaimCheck from './ClaimCheck'
import CritiquePanel from './CritiquePanel'
import RevisionComparison from './RevisionComparison'
import {
  REVIEW_STATUS_PRESENTATION,
  WORKFLOW_STATUS_LABELS,
  finalText,
} from '../lib/messageStudio'

/** A restrained native disclosure, used for evidence subordinate to the draft. */
function Evidence({ summary, children }) {
  return (
    <details className="border-t border-line pt-3">
      <summary className="cursor-pointer text-sm font-medium text-ink-soft transition-colors duration-(--motion-control) marker:text-ink-muted hover:text-ink">
        {summary}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  )
}

/**
 * One generated draft and the evidence behind it.
 *
 * **Disclosures, not tabs.** The previous card used `role="tablist"` with
 * ordinary buttons: no arrow-key navigation, no roving tabindex, so it
 * announced itself as a tablist and then did not behave like one, which is
 * worse for a screen-reader user than plain buttons would have been. Native
 * `<details>` is keyboard-operable and correctly announced for free, and it
 * suits the real priority here — the final draft is what a reviewer reads, and
 * critique and trace are evidence they consult.
 *
 * The final draft is therefore always visible and never behind a control. The
 * original text is never hidden after a revision; it stays in the trace.
 *
 * @param {{
 *   variant: object,
 *   onReview: (action: object) => Promise<void>,
 *   onEdit: () => void,
 *   busy: boolean,
 *   reviewable: boolean,
 * }} props
 */
export default function VariantCard({ variant, onReview, onEdit, busy, reviewable }) {
  const review = REVIEW_STATUS_PRESENTATION[variant.review_status] ?? {
    label: variant.review_status,
    tone: 'neutral',
  }
  const wasRevised = Boolean(variant.revised_text)
  const wasEdited = Boolean(variant.human_edited_text)

  const provenance = wasEdited
    ? 'This is your edited text. The AI original and any revision are preserved in the trace below.'
    : wasRevised
      ? 'This is the revised candidate. The original is preserved in the trace below.'
      : 'This is the original generated candidate; it needed no revision.'

  return (
    <article className="border-b border-line py-5 last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h4 className="text-[15px] font-semibold tracking-tight text-ink">
          Variant {variant.variant_index}
        </h4>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip>{WORKFLOW_STATUS_LABELS[variant.workflow_status] ?? variant.workflow_status}</Chip>
          <Chip tone={review.tone}>{review.label}</Chip>
          {wasEdited ? <Chip tone="accent">Human edited</Chip> : null}
          {variant.original_claim_scan?.flagged ? (
            <Chip tone="caution">Claim scan flagged</Chip>
          ) : null}
        </div>
      </div>

      {/*
        The draft itself: the primary readable content, plain text with the
        model's own line breaks preserved. No Markdown, no HTML — the contract
        supplies a plain string and it is rendered as one.
      */}
      <p className="mt-3 max-w-(--measure-prose) text-[15px] leading-relaxed break-words whitespace-pre-line text-ink">
        {finalText(variant)}
      </p>
      <p className="mt-2 max-w-(--measure-prose) text-xs text-ink-muted">{provenance}</p>

      <div className="mt-4 space-y-3">
        <Evidence summary="AI critique">
          <CritiquePanel critique={variant.critique} />
        </Evidence>

        <Evidence summary="Generation and revision trace">
          <div className="space-y-4">
            <div>
              <h5 className="text-xs font-medium text-ink-muted">
                Why this variant was written this way
              </h5>
              <p className="mt-1 max-w-(--measure-prose) text-sm leading-relaxed break-words text-ink-soft">
                {variant.original_rationale}
              </p>
            </div>

            {/*
              The original is reproduced here only when it differs from the
              draft shown above — after a revision, or after a human edit.
              Printing an identical paragraph twice would suggest the two are
              different texts when the contract says they are the same one.
            */}
            {wasRevised ? (
              <RevisionComparison variant={variant} />
            ) : (
              <div>
                {wasEdited ? (
                  <>
                    <h5 className="text-xs font-medium text-ink-muted">Original AI draft</h5>
                    <p className="mt-1.5 max-w-(--measure-prose) border-l-2 border-line-strong pl-3 text-sm leading-relaxed break-words whitespace-pre-line text-ink-soft">
                      {variant.original_text}
                    </p>
                  </>
                ) : (
                  <h5 className="text-xs font-medium text-ink-muted">
                    Original AI draft — shown above, unchanged by the workflow
                  </h5>
                )}
                <div className="mt-2.5">
                  <ClaimCheck scan={variant.original_claim_scan} label="Claim scan — original" />
                </div>
              </div>
            )}

            <div>
              <h5 className="text-xs font-medium text-ink-muted">Revision decision</h5>
              <p className="mt-1 max-w-(--measure-prose) text-sm leading-relaxed break-words text-ink-soft">
                {variant.revision_reason ?? 'No revision decision was recorded for this variant.'}
              </p>
              <p className="mt-1.5 text-xs text-ink-muted">
                Revision is bounded: a variant is revised at most once, and never again after that.
              </p>
            </div>

            {wasEdited ? (
              <div>
                <h5 className="text-xs font-medium text-ink-muted">Your edited text</h5>
                <p className="mt-1.5 max-w-(--measure-prose) border-l-2 border-oxide pl-3 text-sm leading-relaxed break-words whitespace-pre-line text-ink">
                  {variant.human_edited_text}
                </p>
                <p className="mt-1.5 text-xs text-ink-muted">
                  Stored beside the AI output, never over it. Both stages above remain exactly as
                  the workflow produced them.
                </p>
              </div>
            ) : null}
          </div>
        </Evidence>
      </div>

      {reviewable ? (
        /*
          In the flow, never a fixed bar. A pinned review bar is the element
          that ends up covering the draft it is asking about.
        */
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span className="mr-auto text-xs text-ink-muted">
            {variant.review_status === 'pending'
              ? 'Awaiting your decision'
              : `You marked this ${review.label.toLowerCase()}`}
          </span>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => onReview({ action: 'approve' })}
            className="inline-flex min-h-9 items-center rounded-sm border border-positive/40 bg-positive-soft px-3 py-1.5 text-xs font-medium text-positive transition-colors duration-(--motion-control) hover:border-positive disabled:cursor-not-allowed disabled:opacity-60"
          >
            {variant.review_status === 'approved' ? 'Approved' : 'Approve'}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={() => onReview({ action: 'reject' })}
            className="inline-flex min-h-9 items-center rounded-sm border border-control-line bg-elevated px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-caution hover:text-caution disabled:cursor-not-allowed disabled:opacity-60"
          >
            {variant.review_status === 'rejected' ? 'Rejected' : 'Reject'}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy}
            onClick={onEdit}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-sm border border-control-line bg-elevated px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Pencil size={13} aria-hidden="true" />
            Edit
          </button>
        </div>
      ) : null}
    </article>
  )
}
