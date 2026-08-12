import { RefreshCw } from 'lucide-react'

const PRESENTATION = {
  checking: {
    label: 'Checking backend',
    chip: 'border-line bg-surface-muted text-ink-soft',
    dot: 'bg-ink-muted',
  },
  connected: {
    label: 'Backend connected',
    chip: 'border-positive/25 bg-positive-soft text-positive',
    dot: 'bg-positive',
  },
  unavailable: {
    label: 'Backend unavailable',
    chip: 'border-caution/25 bg-caution-soft text-caution',
    dot: 'bg-caution',
  },
}

/**
 * Live indicator for backend reachability, driven by `GET /health`.
 *
 * @param {{status: 'checking'|'connected'|'unavailable', onRetry?: () => void}} props
 */
export default function ConnectionStatus({ status, onRetry }) {
  const { label, chip, dot } = PRESENTATION[status] ?? PRESENTATION.checking

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        role="status"
        aria-live="polite"
        className={`inline-flex items-center gap-2 rounded-sm border px-2 py-1 text-[11px] font-medium ${chip}`}
      >
        <span className={`size-1.5 rounded-full ${dot}`} aria-hidden="true" />
        {label}
      </span>

      {status === 'unavailable' && onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-sm border border-control-line bg-elevated px-2.5 py-1.5 text-[11px] font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink"
        >
          <RefreshCw size={13} aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  )
}
