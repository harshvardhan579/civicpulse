import { Link } from 'react-router-dom'

import Chip from './Chip'
import { formatDateTime } from '../lib/format'
import { CHANNEL_LABELS, OBJECTIVE_LABELS, RUN_STATUS_PRESENTATION } from '../lib/messageStudio'

/**
 * One run in a campaign's message-run register.
 *
 * **The heading is the link, not the row.** The card this replaces wrapped the
 * whole row in a single anchor, which gave a screen reader one long link name
 * built out of every chip and figure in the row, and swallowed text selection.
 * Here the anchor is the run's own description and everything beside it is
 * ordinary readable text — matching `CampaignRegisterItem`.
 *
 * **Only fields the list endpoint actually returns.** `MessageRunSummary`
 * carries no guidance, no review counts, and no variant text, so this row
 * claims none of those. In particular it never says a run was approved: the
 * summary cannot know, and inventing the claim would misrepresent a human
 * decision that may not have happened.
 *
 * @param {{run: object}} props run is a `MessageRunSummary` from the API.
 */
export default function MessageRunRegisterItem({ run }) {
  const status = RUN_STATUS_PRESENTATION[run.status] ?? { label: run.status, tone: 'neutral' }
  const variants = `${run.variant_count} variant${run.variant_count === 1 ? '' : 's'}`

  return (
    <li className="group grid grid-cols-1 gap-x-6 gap-y-2 border-b border-line px-1 py-4 transition-colors duration-(--motion-control) last:border-b-0 hover:bg-surface-muted md:grid-cols-[minmax(0,1fr)_auto] md:items-baseline md:py-3.5">
      <div className="min-w-0">
        <h3 className="text-[15px] leading-snug font-semibold break-words text-ink">
          <Link
            to={`/messages/runs/${run.id}`}
            className="underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:text-accent hover:decoration-accent group-hover:text-accent"
          >
            {CHANNEL_LABELS[run.channel] ?? run.channel} ·{' '}
            {OBJECTIVE_LABELS[run.objective] ?? run.objective}
          </Link>
        </h3>

        {/*
          Kept on one line with its context rather than as a bare figure, so
          "2 variants" is always read against the per-segment setting that
          produced it.
        */}
        <p className="tabular mt-1 text-sm text-ink-soft">
          {variants} · {run.variants_per_segment} per segment
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
        <Chip tone={status.tone}>{status.label}</Chip>
        {run.is_stale ? (
          <Chip tone="caution" title="This run stopped reporting before it finished.">
            Interrupted
          </Chip>
        ) : null}
        {/*
          A retry is an additional attempt, never an overwrite: the run it was
          started from is still stored and still readable at its own address.
        */}
        {run.retry_of_run_id ? (
          <Chip title="A later attempt of an earlier run. The earlier run is kept.">
            Retry attempt
          </Chip>
        ) : null}
        <time
          dateTime={run.started_at}
          className="tabular text-xs whitespace-nowrap text-ink-muted"
        >
          {formatDateTime(run.started_at)}
        </time>
      </div>
    </li>
  )
}
