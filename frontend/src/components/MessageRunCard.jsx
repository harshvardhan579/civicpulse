import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'

import Chip from './Chip'
import { formatDateTime } from '../lib/format'
import { CHANNEL_LABELS, OBJECTIVE_LABELS, RUN_STATUS_PRESENTATION } from '../lib/messageStudio'

/** One row in a campaign's message-run history. */
export default function MessageRunCard({ run }) {
  const status = RUN_STATUS_PRESENTATION[run.status] ?? { label: run.status, tone: 'neutral' }

  return (
    <Link
      to={`/messages/runs/${run.id}`}
      className="group flex items-center gap-3 rounded-lg border border-line bg-surface p-4 shadow-sm transition-colors hover:border-line-strong"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip tone={status.tone}>{status.label}</Chip>
          {run.is_stale ? <Chip tone="caution">Interrupted</Chip> : null}
          {run.retry_of_run_id ? <Chip>Retry</Chip> : null}
        </div>
        <p className="mt-1.5 text-sm font-medium text-ink">
          {CHANNEL_LABELS[run.channel] ?? run.channel} ·{' '}
          {OBJECTIVE_LABELS[run.objective] ?? run.objective}
        </p>
        <p className="mt-0.5 text-xs text-ink-muted">
          {run.variant_count} variant{run.variant_count === 1 ? '' : 's'} ·{' '}
          {formatDateTime(run.started_at)}
        </p>
      </div>
      <ChevronRight
        size={16}
        className="shrink-0 text-ink-muted transition-colors group-hover:text-ink"
        aria-hidden="true"
      />
    </Link>
  )
}
