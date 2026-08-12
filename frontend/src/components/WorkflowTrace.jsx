import { deriveStages } from '../lib/messageStudio'

/**
 * How each derived stage state is named to a reader.
 *
 * State is carried by the word, never by colour alone. "Not reached" and "Did
 * not complete" are deliberately different: the first says the workflow never
 * got there, the second says it got there and stopped.
 */
const STATE_LABEL = {
  complete: 'Complete',
  skipped: 'Skipped',
  partial: 'Partial',
  failed: 'Did not complete',
  waiting: 'Waiting on you',
  pending: 'Not reached',
}

const STATE_TONE = {
  complete: 'text-positive',
  skipped: 'text-ink-muted',
  partial: 'text-caution',
  failed: 'text-caution',
  waiting: 'text-accent',
  pending: 'text-ink-muted',
}

/**
 * The bounded workflow, as a record of what the stored trace says happened.
 *
 * **A register, not a progress tracker.** The previous presentation was five
 * cards in a horizontal `lg:grid-cols-5` strip, which read as a live pipeline
 * — exactly the wrong signal for a run that finished before the page loaded.
 * The create request is synchronous and the backend emits no per-stage events,
 * so this reports the persisted outcome after the fact. No stage carries a
 * timestamp, because none is recorded.
 *
 * A `running` run always has zero variants — variants and the terminal status
 * are written in the same transaction — so every stage correctly reads "Not
 * reached" while a run is in progress. Nothing here can show a future step as
 * complete.
 *
 * @param {{run: object}} props
 */
export default function WorkflowTrace({ run }) {
  const stages = deriveStages(run)

  return (
    <section aria-labelledby="workflow-trace-heading">
      <h2
        id="workflow-trace-heading"
        className="font-serif text-lg font-normal tracking-tight text-ink"
      >
        Bounded AI workflow
      </h2>
      <p className="mt-0.5 max-w-(--measure-prose) text-sm text-ink-soft">
        What this run actually executed, read back from stored data. Revision runs{' '}
        <strong className="font-semibold text-ink">at most once</strong>, and the whole workflow is
        one synchronous backend request — these are not live updates.
      </p>

      {/*
        An ordered list, because the order is the workflow's own and carries
        meaning. Numbering comes from the markup rather than a drawn stepper.
      */}
      <ol className="mt-4 border-t border-line">
        {stages.map((stage, index) => (
          <li
            key={stage.key}
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-b border-line py-3 last:border-b-0 sm:grid-cols-[auto_14rem_minmax(0,1fr)] sm:items-baseline"
          >
            <span className="tabular w-6 text-xs text-ink-muted" aria-hidden="true">
              {index + 1}.
            </span>
            <h3 className="text-sm font-medium break-words text-ink">{stage.label}</h3>
            <p className="col-start-2 min-w-0 text-sm break-words text-ink-soft sm:col-start-3">
              <span className={`font-medium ${STATE_TONE[stage.state] ?? 'text-ink-soft'}`}>
                {STATE_LABEL[stage.state] ?? stage.state}
              </span>
              {/* Only when the detail adds a fact the state word does not. */}
              {stage.detail ? <span className="text-ink-muted"> · {stage.detail}</span> : null}
            </p>
          </li>
        ))}
      </ol>

      <p className="mt-3 max-w-(--measure-prose) text-xs leading-relaxed text-ink-muted">
        Completing this workflow does not establish that a draft is accurate, compliant, or
        approved. It records that text was generated, assessed by a model, scanned for
        digit-based values absent from the brief, and offered to you for review.
      </p>
    </section>
  )
}
