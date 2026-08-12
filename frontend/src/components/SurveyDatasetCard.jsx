import { FileText, Play, RotateCcw } from 'lucide-react'
import { Link } from 'react-router-dom'

import Chip from './Chip'
import { formatRelativeTime } from '../lib/format'
import { datasetProvenance, statusPresentation } from '../lib/survey'

/**
 * One dataset in a campaign's list.
 *
 * Actions follow state exactly, per the backend's own rules: a pending dataset
 * can be analysed, a running one offers nothing (a second POST is a 409), a
 * succeeded one is read-only (re-analysing would discard reviewer
 * corrections), and a failed one can be retried explicitly. Nothing retries on
 * its own.
 *
 * @param {{dataset: object, onAnalyze?: (dataset: object) => void,
 *   isAnalyzing?: boolean, canAnalyze?: boolean}} props
 */
export default function SurveyDatasetCard({
  dataset,
  onAnalyze,
  isAnalyzing,
  canAnalyze,
  readOnly = false,
}) {
  const status = statusPresentation(dataset.status)
  const provenance = datasetProvenance(dataset)
  const StatusIcon = status.icon

  const isPending = dataset.status === 'pending'
  const isFailed = dataset.status === 'failed'
  const isRunning = dataset.status === 'running'
  // A protected dataset offers no analysis at all: the button would only
  // ever return 403, and the screen explains why once, above.
  const showAnalyze = (isPending || isFailed) && !readOnly

  return (
    <li className="rounded-lg border border-line bg-surface p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink">
            <Link
              to={`/surveys/datasets/${dataset.id}`}
              className="rounded hover:text-accent hover:underline"
            >
              {dataset.name}
            </Link>
          </h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <FileText size={12} aria-hidden="true" />
              {dataset.source_filename}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {dataset.response_count} response{dataset.response_count === 1 ? '' : 's'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Imported {formatRelativeTime(dataset.created_at)}</span>
          </p>
        </div>

        <Chip tone={status.tone} icon={StatusIcon}>
          {status.label}
        </Chip>
      </div>

      {/* Stored provenance only. The current runtime analyzer is never shown
          here — it did not produce this result. */}
      {provenance ? (
        <p className="mt-3 text-xs text-ink-soft">
          <span className="font-medium text-ink">Analyzed by:</span> {provenance.title}
          <span className="text-ink-muted"> · {provenance.detail}</span>
        </p>
      ) : (
        <p className="mt-3 text-xs text-ink-muted">{status.description}</p>
      )}

      {isFailed && dataset.error_message ? (
        <p
          role="status"
          className="mt-3 rounded-md border border-caution/25 bg-caution-soft px-3 py-2 text-xs leading-relaxed text-caution"
        >
          {dataset.error_message}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link
          to={`/surveys/datasets/${dataset.id}`}
          className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
        >
          {dataset.status === 'succeeded' ? 'View results' : 'View dataset'}
        </Link>

        {showAnalyze ? (
          <button
            type="button"
            onClick={() => onAnalyze?.(dataset)}
            disabled={isAnalyzing || !canAnalyze}
            aria-label={`${isFailed ? 'Retry analysis' : 'Analyze responses'} for ${dataset.name}`}
            className="inline-flex items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isFailed ? (
              <RotateCcw size={13} aria-hidden="true" />
            ) : (
              <Play size={13} aria-hidden="true" />
            )}
            {isAnalyzing ? 'Analyzing…' : isFailed ? 'Retry analysis' : 'Analyze responses'}
          </button>
        ) : null}

        {isRunning ? (
          <span className="text-xs text-ink-muted">
            Analysis in progress. A second run is refused while this one is active.
          </span>
        ) : null}
      </div>
    </li>
  )
}
