import { totalTokens } from '../lib/messageStudio'

function Fact({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-ink">{children}</dd>
    </div>
  )
}

/**
 * The engineering record for one run, collapsed by default.
 *
 * Everything here is stored, safe and already exposed by the detail endpoint:
 * provider label, model, call count, token totals, contract versions and the
 * frozen snapshot's segment names. Nothing is derived and nothing is guessed —
 * a provider that reported no usage reads as "not reported", never as zero,
 * because the contract keeps those distinguishable on purpose.
 *
 * What is deliberately absent: prompts, raw request or response bodies, model
 * reasoning, exception text, headers and keys. The API does not return them
 * and this component must never become the place someone adds them.
 *
 * Identifiers live here rather than in the header — an engineer occasionally
 * needs a run id, and no reader ever needs it as a title.
 *
 * @param {{run: object}} props
 */
export default function RunProvenance({ run }) {
  const snapshot = run.input_snapshot ?? {}
  const tokens = totalTokens(run)
  const calls = run.provider_metadata?.provider_call_count

  return (
    <details className="border-t border-line pt-4">
      <summary className="cursor-pointer text-sm font-medium text-ink-soft transition-colors duration-(--motion-control) marker:text-ink-muted hover:text-ink">
        Technical provenance
      </summary>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
        <Fact label="Provider">
          {run.provider}
          {run.model ? ` · ${run.model}` : ''}
        </Fact>
        <Fact label="Provider calls">
          {typeof calls === 'number' ? (
            <span className="tabular">{calls} of 3 maximum</span>
          ) : (
            <span className="text-ink-muted">Not recorded</span>
          )}
        </Fact>
        <Fact label="Tokens">
          {tokens === null ? (
            <span className="text-ink-muted">Not reported by provider</span>
          ) : (
            <span className="tabular">{tokens.toLocaleString()}</span>
          )}
        </Fact>
        <Fact label="Prompt version">
          <span className="tabular">{run.prompt_version}</span>
        </Fact>
        <Fact label="Schema version">
          <span className="tabular">{run.schema_version}</span>
        </Fact>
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
      </dl>

      <div className="mt-4">
        <h3 className="text-xs text-ink-muted">Snapshot segments</h3>
        <p className="mt-0.5 text-sm break-words text-ink">
          {(snapshot.segments ?? []).map((segment) => segment.name).join(', ') || '—'}
        </p>
      </div>

      <p className="mt-4 max-w-(--measure-prose) text-xs leading-relaxed text-ink-muted">
        The run stores a frozen provenance envelope of the campaign and segment values it used.
        Editing the campaign later never changes this run, and a retry reuses this envelope
        exactly. Prompts, raw provider requests and responses, and model reasoning are not stored
        or returned by the API.
      </p>
    </details>
  )
}
