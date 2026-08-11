import { ArrowRight, Undo2, UserPen } from 'lucide-react'

import { SENTIMENT_LABELS, formatConfidence, sentimentPresentation } from '../lib/survey'

function SentimentTag({ sentiment, muted = false }) {
  const presentation = sentimentPresentation(sentiment)
  if (!presentation) {
    return <span className="text-xs text-ink-muted">Not analysed</span>
  }
  const { label, icon: Icon, chipClassName } = presentation
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${
        muted ? 'border-line bg-surface-muted text-ink-soft' : chipClassName
      }`}
    >
      <Icon size={12} aria-hidden="true" />
      {label}
    </span>
  )
}

/**
 * One survey response, with its model label and the reviewer's controls.
 *
 * A card at every width rather than a table row: at 390px a table forces
 * horizontal scrolling, and the response text — the thing being judged — is
 * the widest content on the screen.
 *
 * The layout states the data contract structurally. The model's label is
 * always rendered, in its own labelled slot, whether or not a correction
 * exists; a correction adds a second slot beside it and an explicit
 * "Original model result preserved" note. Nothing ever replaces the model's
 * answer in place, because nothing replaces it in the database.
 *
 * @param {{response: object, onCorrect: (sentiment: string) => void,
 *   onClear: () => void, isSaving?: boolean, disabled?: boolean}} props
 */
export default function SurveyResponseCard({
  response,
  onCorrect,
  onClear,
  isSaving,
  disabled,
  readOnly = false,
}) {
  const isCorrected = Boolean(response.human_sentiment)
  const isAnalyzed = Boolean(response.model_sentiment)

  return (
    <li className="rounded-lg border border-line bg-surface p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm leading-relaxed break-words text-ink">
          {response.response_text}
        </p>
        <span className="shrink-0 rounded border border-line px-1.5 py-px font-mono text-[10px] text-ink-muted">
          Row {response.source_row}
        </span>
      </div>

      {response.segment_label ? (
        <p className="mt-2 text-xs text-ink-muted">
          Segment: <span className="text-ink-soft">{response.segment_label}</span>
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-3">
        <div className="flex w-full items-center justify-between gap-2 sm:block sm:w-auto">
          <p className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
            Model sentiment
          </p>
          <div className="flex items-center gap-2 sm:mt-1">
            <SentimentTag sentiment={response.model_sentiment} muted={isCorrected} />
            {isAnalyzed ? (
              <span className="text-xs text-ink-muted">
                {formatConfidence(response.model_confidence)} confidence
              </span>
            ) : null}
          </div>
        </div>

        {isCorrected ? (
          <>
            <ArrowRight size={14} className="hidden shrink-0 text-ink-muted sm:block" aria-hidden="true" />
            <div className="flex w-full items-center justify-between gap-2 sm:block sm:w-auto">
              <p className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                Human-reviewed
              </p>
              <div className="flex items-center gap-2 sm:mt-1">
                <SentimentTag sentiment={response.human_sentiment} />
                <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
                  <UserPen size={11} aria-hidden="true" />
                  Reviewer
                </span>
              </div>
            </div>
          </>
        ) : null}

        <div className="flex w-full items-center justify-between gap-2 sm:ml-auto sm:block sm:w-auto">
          <p className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">
            Effective result
          </p>
          <div className="sm:mt-1">
            <SentimentTag sentiment={response.effective_sentiment} />
          </div>
        </div>
      </div>

      {isCorrected ? (
        <p className="mt-2 text-xs text-ink-muted">
          Original model result preserved. The correction changes the effective result only.
        </p>
      ) : null}

      {isAnalyzed && !readOnly ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span
            id={`correct-label-${response.id}`}
            className="text-xs font-medium text-ink-soft"
          >
            Correct to:
          </span>
          <div
            role="group"
            aria-labelledby={`correct-label-${response.id}`}
            className="flex flex-wrap gap-1.5"
          >
            {SENTIMENT_LABELS.map((label) => {
              const { label: text } = sentimentPresentation(label)
              const isCurrent = response.human_sentiment === label
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => onCorrect(label)}
                  disabled={isSaving || disabled}
                  aria-pressed={isCurrent}
                  aria-label={`Mark row ${response.source_row} as ${text}`}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    isCurrent
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ink'
                  }`}
                >
                  {text}
                </button>
              )
            })}
          </div>

          {isCorrected ? (
            <button
              type="button"
              onClick={onClear}
              disabled={isSaving || disabled}
              aria-label={`Clear the correction on row ${response.source_row}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Undo2 size={12} aria-hidden="true" />
              Clear correction
            </button>
          ) : null}

          {isSaving ? (
            <span role="status" className="text-xs text-ink-muted">
              Saving…
            </span>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
