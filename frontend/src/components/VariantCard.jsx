import { useId, useState } from 'react'
import { ArrowDown, Pencil } from 'lucide-react'

import Chip from './Chip'
import ClaimCheck from './ClaimCheck'
import CritiquePanel from './CritiquePanel'
import {
  REVIEW_STATUS_PRESENTATION,
  WORKFLOW_STATUS_LABELS,
  finalText,
} from '../lib/messageStudio'

const VIEWS = [
  { key: 'final', label: 'Final' },
  { key: 'critique', label: 'AI critique' },
  { key: 'trace', label: 'Trace' },
]

function TextBlock({ label, children, tone = 'default' }) {
  return (
    <div>
      <h4 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{label}</h4>
      <p
        className={`mt-1 rounded-md border p-3 text-sm leading-relaxed break-words whitespace-pre-line ${
          tone === 'muted'
            ? 'border-line bg-surface-muted text-ink-soft'
            : 'border-line bg-surface text-ink'
        }`}
      >
        {children}
      </p>
    </div>
  )
}

/**
 * One generated variant and its full trace.
 *
 * Three views rather than one long column: a reviewer usually wants the final
 * candidate, sometimes the critique, and occasionally the whole
 * original → revision chain. The original text is never hidden after a
 * revision — the Trace view always shows both.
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
  const [view, setView] = useState('final')
  const tabsId = useId()

  const review = REVIEW_STATUS_PRESENTATION[variant.review_status] ?? {
    label: variant.review_status,
    tone: 'neutral',
  }
  const wasRevised = Boolean(variant.revised_text)
  const wasEdited = Boolean(variant.human_edited_text)

  return (
    <article className="rounded-lg border border-line bg-surface shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-4 sm:px-5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight text-ink">
            Variant {variant.variant_index}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Chip>{WORKFLOW_STATUS_LABELS[variant.workflow_status] ?? variant.workflow_status}</Chip>
            <Chip tone={review.tone}>{review.label}</Chip>
            {wasEdited ? <Chip tone="accent">Human edited</Chip> : null}
            {variant.original_claim_scan?.flagged ? (
              <Chip tone="caution">Claim check flagged</Chip>
            ) : null}
          </div>
        </div>

        <div
          role="tablist"
          aria-label={`Variant ${variant.variant_index} views`}
          className="flex shrink-0 rounded-md border border-line bg-surface-muted p-0.5"
        >
          {VIEWS.map((item) => (
            <button
              key={item.key}
              id={`${tabsId}-${item.key}-tab`}
              role="tab"
              type="button"
              aria-selected={view === item.key}
              aria-controls={`${tabsId}-${item.key}-panel`}
              onClick={() => setView(item.key)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                view === item.key
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="p-4 sm:p-5">
        {view === 'final' ? (
          <div
            id={`${tabsId}-final-panel`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-final-tab`}
            className="space-y-4"
          >
            <TextBlock label="Current candidate">{finalText(variant)}</TextBlock>
            <p className="text-xs text-ink-muted">
              {wasEdited
                ? 'This is your edited text. The AI original and any revision are preserved under Trace.'
                : wasRevised
                  ? 'This is the revised candidate. The original is preserved under Trace.'
                  : 'This is the original generated candidate; it needed no revision.'}
            </p>
          </div>
        ) : null}

        {view === 'critique' ? (
          <div
            id={`${tabsId}-critique-panel`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-critique-tab`}
          >
            <CritiquePanel critique={variant.critique} />
          </div>
        ) : null}

        {view === 'trace' ? (
          <div
            id={`${tabsId}-trace-panel`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-trace-tab`}
            className="space-y-4"
          >
            <TextBlock label="Original AI text" tone="muted">
              {variant.original_text}
            </TextBlock>

            <div>
              <h4 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                Why this variant was written this way
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {variant.original_rationale}
              </p>
            </div>

            <ClaimCheck scan={variant.original_claim_scan} label="Claim check — original" />

            <div className="rounded-md border border-line bg-surface-muted p-3">
              <h4 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                Revision decision
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                {variant.revision_reason ?? 'No revision decision was recorded for this variant.'}
              </p>
              <p className="mt-1.5 text-xs text-ink-muted">
                Revision is bounded: a variant is revised at most once, and never again after that.
              </p>
            </div>

            {wasRevised ? (
              <>
                <div className="flex justify-center text-ink-muted" aria-hidden="true">
                  <ArrowDown size={16} />
                </div>
                <TextBlock label="Revised candidate">{variant.revised_text}</TextBlock>
                <ClaimCheck scan={variant.revised_claim_scan} label="Claim check — revision" />
              </>
            ) : null}

            {wasEdited ? (
              <>
                <div className="flex justify-center text-ink-muted" aria-hidden="true">
                  <ArrowDown size={16} />
                </div>
                <TextBlock label="Human-edited text">{variant.human_edited_text}</TextBlock>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {reviewable ? (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-muted px-4 py-3 sm:px-5">
          <span className="mr-auto text-xs text-ink-muted">
            {variant.review_status === 'pending'
              ? 'Awaiting your decision'
              : `You marked this ${review.label.toLowerCase()}`}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => onReview({ action: 'approve' })}
            className="rounded-md border border-positive/30 bg-positive-soft px-3 py-1.5 text-xs font-medium text-positive transition-colors hover:border-positive/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {variant.review_status === 'approved' ? 'Approved' : 'Approve'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onReview({ action: 'reject' })}
            className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-caution/40 hover:text-caution disabled:cursor-not-allowed disabled:opacity-60"
          >
            {variant.review_status === 'rejected' ? 'Rejected' : 'Reject'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onEdit}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Pencil size={13} aria-hidden="true" />
            Edit
          </button>
        </footer>
      ) : null}
    </article>
  )
}
