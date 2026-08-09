import { Inbox } from 'lucide-react'
import { useOutletContext } from 'react-router-dom'

import { API_BASE_URL } from '../lib/api'

/** Capabilities planned for later phases. Descriptions only — no data. */
const PLANNED_CAPABILITIES = [
  'Fictional, nonpartisan campaign briefs',
  'Synthetic audience segments',
  'Structured AI message generation with critique and bounded revision',
  'Human review of every generated message',
  'Synthetic survey ingestion with sentiment and theme analysis',
]

const STATUS_TEXT = {
  checking: 'Checking…',
  connected: 'Connected',
  unavailable: 'Unavailable',
}

export default function Overview() {
  const { status, service, error } = useOutletContext()

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section className="rounded-lg border border-line bg-surface p-6 shadow-sm sm:p-8 lg:col-span-2">
        <span
          className="grid size-10 place-items-center rounded-md border border-line bg-surface-muted text-ink-soft"
          aria-hidden="true"
        >
          <Inbox size={18} />
        </span>

        <h2 className="mt-4 text-xl font-semibold tracking-tight text-ink">
          Phase 0 — foundation ready
        </h2>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-soft">
          The workspace is wired end to end: this interface, the CivicPulse API,
          and PostgreSQL. Nothing has been created yet, and there is no data to
          show.
        </p>

        <h3 className="mt-6 text-xs font-medium tracking-wider text-ink-muted uppercase">
          Planned for later phases
        </h3>
        <ul className="mt-3 space-y-2">
          {PLANNED_CAPABILITIES.map((capability) => (
            <li
              key={capability}
              className="flex gap-2.5 text-sm leading-relaxed text-ink-soft"
            >
              <span
                className="mt-2 size-1 shrink-0 rounded-full bg-line-strong"
                aria-hidden="true"
              />
              {capability}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border border-line bg-surface p-6 shadow-sm">
        <h2 className="text-xs font-medium tracking-wider text-ink-muted uppercase">
          Backend connection
        </h2>

        <dl className="mt-4 space-y-4 text-sm">
          <div>
            <dt className="text-xs text-ink-muted">Status</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {STATUS_TEXT[status] ?? STATUS_TEXT.checking}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-ink-muted">API base URL</dt>
            <dd className="mt-0.5 font-mono text-xs break-all text-ink-soft">
              {API_BASE_URL}
            </dd>
          </div>

          {service ? (
            <>
              <div>
                <dt className="text-xs text-ink-muted">Service</dt>
                <dd className="mt-0.5 font-mono text-xs text-ink-soft">
                  {service.service}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-muted">Version</dt>
                <dd className="mt-0.5 font-mono text-xs text-ink-soft">
                  {service.version}
                </dd>
              </div>
            </>
          ) : null}
        </dl>

        {status === 'unavailable' ? (
          <p className="mt-5 rounded-md border border-caution/20 bg-caution-soft px-3 py-2.5 text-xs leading-relaxed text-caution">
            {error ?? 'The CivicPulse API could not be reached.'} Start the stack
            with <code className="font-mono">docker compose up -d</code>, then
            retry.
          </p>
        ) : null}
      </section>
    </div>
  )
}
