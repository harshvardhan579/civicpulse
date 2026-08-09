import { AlertTriangle, Check, Clock, Minus, X } from 'lucide-react'

import { deriveStages } from '../lib/messageStudio'

const STATE_PRESENTATION = {
  complete: { icon: Check, label: 'Complete', className: 'border-positive/30 bg-positive-soft text-positive' },
  skipped: { icon: Minus, label: 'Skipped', className: 'border-line-strong bg-surface-muted text-ink-soft' },
  partial: { icon: AlertTriangle, label: 'Partial', className: 'border-caution/30 bg-caution-soft text-caution' },
  failed: { icon: X, label: 'Did not complete', className: 'border-caution/30 bg-caution-soft text-caution' },
  waiting: { icon: Clock, label: 'Waiting on you', className: 'border-accent/30 bg-accent-soft text-accent' },
  pending: { icon: Minus, label: 'Not reached', className: 'border-line bg-surface text-ink-muted' },
}

/**
 * The five-stage bounded workflow, derived from persisted run data.
 *
 * Deliberately not a live progress bar: the create request is synchronous and
 * the backend emits no per-stage events, so this reports what the stored trace
 * says happened rather than implying the client watched it happen. No stage
 * carries a timestamp, because none is recorded.
 *
 * @param {{run: object}} props
 */
export default function WorkflowTrace({ run }) {
  const stages = deriveStages(run)

  return (
    <section aria-labelledby="workflow-trace-heading" className="rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="workflow-trace-heading" className="text-sm font-semibold tracking-wide text-ink uppercase">
          Bounded AI workflow
        </h2>
        <p className="text-xs text-ink-muted">
          Revision runs <strong className="font-semibold text-ink-soft">at most once</strong> · at
          most 3 provider calls per run
        </p>
      </div>

      <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {stages.map((stage, index) => {
          const presentation = STATE_PRESENTATION[stage.state] ?? STATE_PRESENTATION.pending
          const Icon = presentation.icon
          return (
            <li
              key={stage.key}
              className="relative flex min-w-0 flex-col rounded-md border border-line bg-surface-muted p-3"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-full border ${presentation.className}`}
                  aria-hidden="true"
                >
                  <Icon size={13} />
                </span>
                <span className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                  Step {index + 1}
                </span>
              </div>
              <h3 className="mt-2 text-sm font-medium text-ink">{stage.label}</h3>
              {/* State as text, never colour alone. */}
              <p className="mt-0.5 text-xs font-medium text-ink-soft">{presentation.label}</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">{stage.detail}</p>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
