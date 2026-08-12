import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import EditVariantDialog from '../components/EditVariantDialog'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import ReadOnlyNotice from '../components/ReadOnlyNotice'
import RunHeader from '../components/RunHeader'
import RunProvenance from '../components/RunProvenance'
import VariantCard from '../components/VariantCard'
import WorkflowTrace from '../components/WorkflowTrace'
import { api } from '../lib/api'
import { canRetry, groupBySegment } from '../lib/messageStudio'
import { useApiResource } from '../lib/useApiResource'
import { useCampaignProtection } from '../lib/useCampaignProtection'

const REVIEWABLE_RUN_STATES = new Set(['succeeded', 'partial'])

/**
 * One message run, as an inspectable research record.
 *
 * **Reading never writes.** The detail GET is read-only on the backend — a
 * stale run is reported through `is_stale` and never repaired on read — and
 * this page issues no write of its own. Every mutation here is an explicit
 * human action.
 *
 * A slightly wider measure than Message Studio (60rem against 52rem), earned
 * by the original-versus-revision comparison, which needs two readable columns
 * side by side. Prose inside it stays bounded to `--measure-prose`, so the
 * extra width goes to the comparison rather than to longer lines.
 */
export default function MessageRunDetail() {
  const { runId } = useParams()
  const navigate = useNavigate()

  const {
    data: run,
    status,
    error,
    refresh,
  } = useApiResource(`message-run:${runId}`, (signal) => api.getMessageRun(runId, { signal }))

  // Called unconditionally, above the loading/error guards: hooks must run in
  // the same order every render. The id is simply undefined until the run
  // arrives, which the hook handles.
  const { readOnly } = useCampaignProtection(run?.campaign_id)

  const [busyVariantId, setBusyVariantId] = useState(null)
  const [editing, setEditing] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [isRetrying, setIsRetrying] = useState(false)

  async function review(variant, body) {
    // One request per explicit action: a second activation while this variant
    // is in flight is refused here, and its buttons are disabled meanwhile.
    if (busyVariantId) return
    setBusyVariantId(variant.id)
    setActionError(null)
    try {
      await api.reviewMessageVariant(runId, variant.id, body)
      // Refetch rather than patch locally: the server decides the resulting
      // state (an edit resets review to pending), and echoing a guess would
      // eventually disagree with it.
      refresh()
    } catch (caught) {
      setActionError(caught?.message ?? 'That review action could not be saved.')
    } finally {
      setBusyVariantId(null)
    }
  }

  async function handleEdit(text) {
    await api.reviewMessageVariant(runId, editing.id, {
      action: 'edit',
      human_edited_text: text,
    })
    setEditing(null)
    refresh()
  }

  async function handleRetry() {
    if (isRetrying) return
    setIsRetrying(true)
    setActionError(null)
    try {
      const replacement = await api.retryMessageRun(runId)
      // Only the returned child id. The parent is untouched and stays readable
      // at its own address.
      navigate(`/messages/runs/${replacement.id}`)
    } catch (caught) {
      setActionError(caught?.message ?? 'This run could not be retried.')
      setIsRetrying(false)
    }
  }

  if (status === 'loading') return <LoadingState label="Loading run trace…" />
  if (status === 'error') return <ErrorState message={error} onRetry={refresh} />
  if (!run) return null

  // A protected showcase run stays fully readable; only its review and retry
  // controls go, since every one of them would return 403.
  const reviewable = REVIEWABLE_RUN_STATES.has(run.status) && !readOnly
  const groups = groupBySegment(run.variants)
  const retryable = canRetry(run) && !readOnly

  return (
    <div className="max-w-[60rem] space-y-8">
      <RunHeader run={run} />

      {/*
        A failed or partial outcome is a headline fact, never something a
        reader has to open a disclosure to discover.
      */}
      {run.error_code ? (
        <section
          role="alert"
          aria-labelledby="run-outcome-heading"
          className="border-l-2 border-caution bg-caution-soft px-4 py-3"
        >
          <h2 id="run-outcome-heading" className="text-sm font-semibold text-ink">
            {run.status === 'failed'
              ? 'This run did not produce any variants'
              : 'This run completed only partially'}
          </h2>
          <p className="mt-1 max-w-(--measure-prose) text-sm leading-relaxed break-words text-ink-soft">
            {run.error_message}
          </p>
          <p className="mt-1.5 text-xs text-ink-muted">
            Reference: <code className="font-mono">{run.error_code}</code>
            {run.variants.length > 0
              ? ' · Variants produced before the failure are preserved below.'
              : ''}
          </p>
        </section>
      ) : null}

      <WorkflowTrace run={run} />

      {/* --- Retry lineage -------------------------------------------------- */}
      {run.retry_of_run_id || retryable ? (
        <section aria-labelledby="retry-heading">
          <h2 id="retry-heading" className="font-serif text-lg font-normal tracking-tight text-ink">
            Attempt lineage
          </h2>

          {run.retry_of_run_id ? (
            <p className="mt-1 max-w-(--measure-prose) text-sm leading-relaxed text-ink-soft">
              This run is a later attempt of{' '}
              <Link
                to={`/messages/runs/${run.retry_of_run_id}`}
                className="font-medium text-accent underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:decoration-accent"
              >
                an earlier run
              </Link>
              . That run is kept exactly as it was recorded — a retry adds an attempt, it never
              replaces one.
            </p>
          ) : null}

          {retryable ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
              <p className="max-w-(--measure-prose) text-sm text-ink-soft">
                A retry creates a{' '}
                <strong className="font-semibold text-ink">separate new run</strong> from this
                run&apos;s frozen inputs. This run stays exactly as recorded.
              </p>
              <button
                type="button"
                onClick={handleRetry}
                disabled={isRetrying}
                aria-busy={isRetrying}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-sm border border-control-line bg-elevated px-4 py-2 text-sm font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw size={14} aria-hidden="true" />
                {isRetrying ? 'Creating the new run…' : 'Retry run'}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {readOnly ? <ReadOnlyNotice action="Reviewing these variants" /> : null}

      {actionError ? (
        <p role="alert" className="text-sm font-medium break-words text-caution">
          {actionError}
        </p>
      ) : null}

      {/* --- Drafts by audience segment ------------------------------------- */}
      <section aria-labelledby="drafts-heading">
        <h2 id="drafts-heading" className="font-serif text-lg font-normal tracking-tight text-ink">
          Drafts by audience segment
        </h2>

        {groups.length === 0 ? (
          <p className="mt-2 max-w-(--measure-prose) text-sm text-ink-soft">
            No variants were produced, so there is nothing to review.
          </p>
        ) : (
          <div className="mt-4 space-y-8">
            {/*
              Segment order and variant order are the API's own: the detail
              response orders variants by (segment_name_snapshot, variant_index)
              and `groupBySegment` walks that array without sorting it.
            */}
            {groups.map((group) => (
              <section key={group.segmentName} aria-label={group.segmentName}>
                <h3 className="flex flex-wrap items-baseline gap-x-2 border-b border-line pb-2 text-sm font-semibold text-ink">
                  <span className="break-words">{group.segmentName}</span>
                  <span className="tabular text-xs font-normal text-ink-muted">
                    {group.variants.length} draft{group.variants.length === 1 ? '' : 's'}
                  </span>
                </h3>
                <div>
                  {group.variants.map((variant) => (
                    <VariantCard
                      key={variant.id}
                      variant={variant}
                      reviewable={reviewable}
                      busy={busyVariantId === variant.id}
                      onReview={(body) => review(variant, body)}
                      onEdit={() => setEditing(variant)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>

      <RunProvenance run={run} />

      {editing ? (
        <EditVariantDialog
          variant={editing}
          onClose={() => setEditing(null)}
          onSubmit={handleEdit}
        />
      ) : null}
    </div>
  )
}
