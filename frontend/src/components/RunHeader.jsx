import { ArrowLeft, FlaskConical, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'

import Chip from './Chip'
import SyntheticBadge from './SyntheticBadge'
import { formatDateTime } from '../lib/format'
import {
  CHANNEL_LABELS,
  OBJECTIVE_LABELS,
  RUN_STATUS_PRESENTATION,
  reviewProgress,
  revisionSummary,
} from '../lib/messageStudio'

function Fact({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-ink">{children}</dd>
    </div>
  )
}

/**
 * Run identity and the facts a reader needs before anything else.
 *
 * Campaign title comes from `input_snapshot`, not a live campaign fetch: the
 * snapshot is what this run actually used, and showing the current title would
 * misrepresent a run whose campaign has since been edited.
 *
 * **Reader-facing facts only.** Provider implementation, token counts, prompt
 * and schema versions and raw identifiers moved to `RunProvenance`, because
 * none of them explains the drafts below — they explain the machinery. What
 * stays here is what a reviewer acts on: how many audiences and drafts, how
 * much review is outstanding, whether anything was revised, and when it ran.
 *
 * @param {{run: object}} props
 */
export default function RunHeader({ run }) {
  const snapshot = run.input_snapshot ?? {}
  const status = RUN_STATUS_PRESENTATION[run.status] ?? { label: run.status, tone: 'neutral' }
  const segmentCount = (snapshot.segments ?? []).length
  const review = reviewProgress(run)
  const revision = revisionSummary(run)

  return (
    <header>
      <Link
        to={`/messages?campaign=${run.campaign_id}`}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:text-accent hover:decoration-accent"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Back to Message Studio
      </Link>

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <Chip tone={status.tone}>{status.label}</Chip>
        {/*
          `is_stale` is computed on read from the staleness window and is only
          ever true for a `running` run. It is not a stored status — the run is
          still recorded as running, and this says exactly that.
        */}
        {run.is_stale ? (
          <Chip tone="caution" title="This run stopped reporting before it finished.">
            Stopped reporting
          </Chip>
        ) : null}
        <SyntheticBadge />
        {/* Provenance of *this run*, read from stored data — a reader must be
            able to tell a live-model run from a deterministic demo one without
            checking which provider happens to be configured right now. */}
        {run.provider === 'fake' ? (
          <Chip tone="accent" icon={FlaskConical}>
            Deterministic AI demo
          </Chip>
        ) : (
          <Chip tone="positive" icon={Sparkles}>
            Live AI provider · {run.model}
          </Chip>
        )}
      </div>

      <h1 className="mt-3 font-serif text-2xl font-normal tracking-tight break-words text-ink">
        {snapshot.campaign_title ?? 'Message run'}
      </h1>
      <p className="mt-1 text-sm break-words text-ink-soft">
        {CHANNEL_LABELS[run.channel] ?? run.channel} ·{' '}
        {OBJECTIVE_LABELS[run.objective] ?? run.objective}
      </p>

      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-4 sm:grid-cols-3 lg:grid-cols-6">
        <Fact label="Audience segments">
          <span className="tabular">{segmentCount}</span>
        </Fact>
        <Fact label="Drafts">
          <span className="tabular">{run.variant_count}</span>
        </Fact>
        <Fact label="Human review">{review.label}</Fact>
        <Fact label="Revision">{revision}</Fact>
        <Fact label="Started">
          <time dateTime={run.started_at} className="tabular">
            {formatDateTime(run.started_at)}
          </time>
        </Fact>
        <Fact label="Finished">
          {run.finished_at ? (
            <time dateTime={run.finished_at} className="tabular">
              {formatDateTime(run.finished_at)}
            </time>
          ) : (
            <span className="text-ink-muted">Not finished</span>
          )}
        </Fact>
      </dl>

      {run.guidance ? (
        <div className="mt-5 border-l-2 border-line-strong pl-3">
          <h2 className="text-xs text-ink-muted">Creative guidance supplied</h2>
          {/* Plain text, line breaks preserved exactly as they were stored. */}
          <p className="mt-1 max-w-(--measure-prose) text-sm leading-relaxed break-words whitespace-pre-line text-ink">
            {run.guidance}
          </p>
          <p className="mt-1.5 text-xs text-ink-muted">
            Guidance steers tone and emphasis only. It is never treated as factual evidence.
          </p>
        </div>
      ) : null}
    </header>
  )
}
