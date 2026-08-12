import { ArrowLeft, FlaskConical, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'

import Chip from './Chip'
import SyntheticBadge from './SyntheticBadge'
import { formatDateTime } from '../lib/format'
import {
  CHANNEL_LABELS,
  OBJECTIVE_LABELS,
  RUN_STATUS_PRESENTATION,
  totalTokens,
} from '../lib/messageStudio'

function Fact({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-ink-soft">{children}</dd>
    </div>
  )
}

/**
 * Run identity and provenance.
 *
 * Campaign title comes from `input_snapshot`, not a live campaign fetch: the
 * snapshot is what this run actually used, and showing the current title would
 * misrepresent a run whose campaign has since been edited.
 *
 * Raw UUID provenance lives in a collapsed technical section — useful for an
 * engineer, noise for everyone else.
 *
 * @param {{run: object}} props
 */
export default function RunHeader({ run }) {
  const snapshot = run.input_snapshot ?? {}
  const status = RUN_STATUS_PRESENTATION[run.status] ?? { label: run.status, tone: 'neutral' }
  const tokens = totalTokens(run)
  const calls = run.provider_metadata?.provider_call_count

  return (
    <header className="rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
      <Link
        to={`/messages?campaign=${run.campaign_id}`}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft transition-colors hover:text-ink"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Back to Message Studio
      </Link>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Chip tone={status.tone}>{status.label}</Chip>
        {run.is_stale ? <Chip tone="caution">Interrupted</Chip> : null}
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
        {run.retry_of_run_id ? (
          <Chip>
            Retry of{' '}
            <Link
              to={`/messages/runs/${run.retry_of_run_id}`}
              className="underline underline-offset-2"
            >
              an earlier run
            </Link>
          </Chip>
        ) : null}
      </div>

      <h1 className="mt-2.5 font-serif text-2xl font-normal tracking-tight break-words text-ink">
        {snapshot.campaign_title ?? 'Message run'}
      </h1>
      <p className="mt-1 text-sm text-ink-soft">
        {CHANNEL_LABELS[run.channel] ?? run.channel} ·{' '}
        {OBJECTIVE_LABELS[run.objective] ?? run.objective}
      </p>

      {/* Two-up even on mobile: eight single-column facts pushed the workflow
          trace — the point of the page — far below the fold on a 390px screen. */}
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3.5 lg:grid-cols-4">
        <Fact label="Provider">
          {run.provider}
          {run.model ? ` · ${run.model}` : ''}
        </Fact>
        <Fact label="Provider calls">
          {typeof calls === 'number' ? `${calls} of 3 maximum` : 'Not recorded'}
        </Fact>
        <Fact label="Tokens">
          {tokens === null ? 'Not reported by provider' : tokens.toLocaleString()}
        </Fact>
        <Fact label="Variants">{run.variant_count}</Fact>
        <Fact label="Started">{formatDateTime(run.started_at)}</Fact>
        <Fact label="Finished">
          {run.finished_at ? formatDateTime(run.finished_at) : 'Not finished'}
        </Fact>
        <Fact label="Prompt version">{run.prompt_version}</Fact>
        <Fact label="Schema version">{run.schema_version}</Fact>
      </dl>

      {run.guidance ? (
        <div className="mt-5 rounded-md border border-line bg-surface-muted p-3">
          <h2 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            Creative guidance supplied
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{run.guidance}</p>
          <p className="mt-1.5 text-xs text-ink-muted">
            Guidance steers tone and emphasis only. It is never treated as factual evidence.
          </p>
        </div>
      ) : null}

      <details className="mt-4 rounded-md border border-line bg-surface-muted p-3">
        <summary className="cursor-pointer text-xs font-medium text-ink-soft">
          Technical provenance
        </summary>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <Fact label="Run ID">
            <code className="font-mono text-xs break-all">{run.id}</code>
          </Fact>
          <Fact label="Campaign ID">
            <code className="font-mono text-xs break-all">{run.campaign_id}</code>
          </Fact>
          {run.retry_of_run_id ? (
            <Fact label="Retry of run ID">
              <code className="font-mono text-xs break-all">{run.retry_of_run_id}</code>
            </Fact>
          ) : null}
          <Fact label="Snapshot segments">
            {(snapshot.segments ?? []).map((segment) => segment.name).join(', ') || '—'}
          </Fact>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-ink-muted">
          The run stores a frozen provenance envelope of the campaign and segment values it used.
          Editing the campaign later never changes this run, and a retry reuses this envelope
          exactly.
        </p>
      </details>
    </header>
  )
}
