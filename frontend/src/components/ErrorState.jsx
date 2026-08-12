import { CircleAlert, RefreshCw } from 'lucide-react'

/**
 * Reusable error block with a retry action.
 *
 * @param {{message: string, onRetry?: () => void}} props
 */
export default function ErrorState({ message, onRetry }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-md border border-caution/30 bg-caution-soft p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <CircleAlert size={18} className="mt-0.5 shrink-0 text-caution" aria-hidden="true" />
        <p className="text-sm leading-relaxed break-words text-caution">{message}</p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-control-line bg-elevated px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink"
        >
          <RefreshCw size={13} aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  )
}
