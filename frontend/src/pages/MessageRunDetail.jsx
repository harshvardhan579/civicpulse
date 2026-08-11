import { useState } from 'react'
import { RefreshCw, Users } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'

import EditVariantDialog from '../components/EditVariantDialog'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import RunHeader from '../components/RunHeader'
import VariantCard from '../components/VariantCard'
import WorkflowTrace from '../components/WorkflowTrace'
import { api } from '../lib/api'
import { canRetry, groupBySegment } from '../lib/messageStudio'
import { useApiResource } from '../lib/useApiResource'
import ReadOnlyNotice from '../components/ReadOnlyNotice'
import { useCampaignProtection } from '../lib/useCampaignProtection'

const REVIEWABLE_RUN_STATES = new Set(['succeeded', 'partial'])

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
      navigate(`/messages/runs/${replacement.id}`)
    } catch (caught) {
      setActionError(caught?.message ?? 'This run could not be retried.')
      setIsRetrying(false)
    }
  }

  if (status === 'loading') return <LoadingState label="Loading run trace…" />
  if (status === 'error') return <ErrorState message={error} onRetry={refresh} />
  if (!run) return null

  // A protected showcase run stays fully readable; only its review controls
  // go, since every one of them would return 403.
  const reviewable = REVIEWABLE_RUN_STATES.has(run.status) && !readOnly
  const groups = groupBySegment(run.variants)
  const retryable = canRetry(run)

  return (
    <div className="space-y-6">
      <RunHeader run={run} />

      {run.error_code ? (
        <section
          role="alert"
          className="rounded-lg border border-caution/25 bg-caution-soft p-5 shadow-sm"
        >
          <h2 className="text-sm font-semibold text-ink">
            {run.status === 'failed'
              ? 'This run did not produce any variants'
              : 'This run completed only partially'}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{run.error_message}</p>
          <p className="mt-1 text-xs text-ink-muted">
            Reference: <code className="font-mono">{run.error_code}</code>
            {run.variants.length > 0
              ? ' · Variants produced before the failure are preserved below.'
              : ''}
          </p>
        </section>
      ) : null}

      <WorkflowTrace run={run} />

      {retryable ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4 shadow-sm sm:px-5">
          <p className="text-sm text-ink-soft">
            <span className="font-medium text-ink">Retry this run.</span> A retry creates a{' '}
            <strong className="font-semibold">new linked run</strong> using this run&apos;s frozen
            inputs — the original stays exactly as recorded.
          </p>
          <button
            type="button"
            onClick={handleRetry}
            disabled={isRetrying}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw size={14} aria-hidden="true" />
            {isRetrying ? 'Retrying…' : 'Retry run'}
          </button>
        </section>
      ) : null}

      {readOnly ? <ReadOnlyNotice action="Reviewing these variants" /> : null}

      {actionError ? (
        <p role="alert" className="text-sm text-caution">
          {actionError}
        </p>
      ) : null}

      {groups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-muted px-6 py-10 text-center">
          <p className="text-sm font-medium text-ink">No variants were produced</p>
          <p className="mt-1 text-sm text-ink-soft">
            The generation stage did not complete, so there is nothing to review.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.segmentName} className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-ink uppercase">
                <Users size={15} aria-hidden="true" />
                {group.segmentName}
                <span className="font-normal text-ink-muted normal-case">
                  · {group.variants.length} variant{group.variants.length === 1 ? '' : 's'}
                </span>
              </h2>
              <div className="grid gap-4">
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
