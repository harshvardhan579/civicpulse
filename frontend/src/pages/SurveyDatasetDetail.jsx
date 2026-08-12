import { useState } from 'react'
import { ArrowLeft, FileText, Play, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import Chip from '../components/Chip'
import ConfirmDialog from '../components/ConfirmDialog'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import SentimentDistribution from '../components/SentimentDistribution'
import SurveyResponseCard from '../components/SurveyResponseCard'
import { api } from '../lib/api'
import { formatDateTime } from '../lib/format'
import {
  SENTIMENT_LABELS,
  datasetProvenance,
  distributionsDiffer,
  formatConfidence,
  sentimentPresentation,
  statusPresentation,
} from '../lib/survey'
import { useApiResource } from '../lib/useApiResource'
import ReadOnlyNotice from '../components/ReadOnlyNotice'
import { useCampaignProtection } from '../lib/useCampaignProtection'

/** How many responses render before the reader asks for more. */
const PAGE_SIZE = 25

function Metric({ label, value, hint }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2.5">
      <p className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">{label}</p>
      <p className="mt-0.5 text-lg font-semibold text-ink">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-ink-muted">{hint}</p> : null}
    </div>
  )
}

export default function SurveyDatasetDetail() {
  const { datasetId } = useParams()
  const navigate = useNavigate()

  const [filter, setFilter] = useState('')
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [savingId, setSavingId] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const dataset = useApiResource(`survey:dataset:${datasetId}`, (signal) =>
    api.getSurveyDataset(datasetId, { signal }),
  )
  const config = useApiResource('survey:config', (signal) => api.getSurveyConfig({ signal }))
  // The dataset carries only a campaign id, so protection is resolved through
  // the shared hook rather than re-derived here.
  const { readOnly } = useCampaignProtection(dataset.data?.campaign_id)

  const data = dataset.data
  const status = statusPresentation(data?.status)
  const provenance = datasetProvenance(data)
  const StatusIcon = status.icon

  const responses = data?.responses ?? []
  const filtered = filter
    ? responses.filter((response) => response.effective_sentiment === filter)
    : responses
  const shown = filtered.slice(0, visible)

  const corrected = distributionsDiffer(data?.model_distribution, data?.effective_distribution)

  async function withRefresh(action, responseId) {
    setSavingId(responseId)
    setActionError(null)
    try {
      await action()
      // The server decides the outcome — refetch rather than patch locally.
      dataset.refresh()
    } catch (caught) {
      setActionError(caught?.message ?? 'That change could not be saved.')
    } finally {
      setSavingId(null)
    }
  }

  async function handleAnalyze() {
    if (isAnalyzing) return
    setIsAnalyzing(true)
    setActionError(null)
    try {
      await api.analyzeSurveyDataset(datasetId)
    } catch (caught) {
      setActionError(caught?.message ?? 'That analysis could not be started.')
    } finally {
      setIsAnalyzing(false)
      dataset.refresh()
    }
  }

  // Only the *first* load takes over the page. `useApiResource` keeps the
  // previous data across a refresh, so a refetch after a correction updates in
  // place instead of replacing the whole view with a spinner and throwing away
  // the reader's scroll position mid-review.
  async function handleDelete() {
    // No local `isDeleting` guard: ConfirmDialog already refuses a second
    // click while one is in flight, and duplicating the guard here would put
    // the same rule in two places. The error is rethrown so the dialog can
    // show it — navigating away on failure would report a success that did
    // not happen.
    await api.deleteSurveyDataset(datasetId)
    setConfirmingDelete(false)
    // Back to the list this dataset belonged to, scoped to its campaign.
    // `replace` so Back does not return to a page that no longer exists.
    navigate(`/surveys?campaign=${data.campaign_id}`, { replace: true })
  }

  if (dataset.status === 'loading' && !data) return <LoadingState label="Loading dataset…" />
  if (dataset.status === 'error') {
    return <ErrorState message={dataset.error} onRetry={dataset.refresh} />
  }
  if (!data) return null

  const isRefreshing = dataset.status === 'loading'

  const analyzerReady = config.data?.configured === true
  const canAnalyze = (data.status === 'pending' || data.status === 'failed') && !readOnly

  return (
    <div className="space-y-6">
      <div>
        <Link
          to={`/surveys?campaign=${data.campaign_id}`}
          className="inline-flex items-center gap-1.5 text-sm text-ink-muted transition-colors hover:text-ink"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Survey Intelligence
        </Link>
      </div>

      {/* --- Header ------------------------------------------------------- */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">{data.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <FileText size={12} aria-hidden="true" />
              {data.source_filename}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {data.response_count} response{data.response_count === 1 ? '' : 's'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Imported {formatDateTime(data.created_at)}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isRefreshing ? (
            <span role="status" className="text-xs text-ink-muted">
              Updating…
            </span>
          ) : null}
          <Chip tone={status.tone} icon={StatusIcon}>
            {status.label}
          </Chip>
          {/* Destructive, so it is an outline that only turns cautionary on
              hover — discoverable without competing with the primary action.
              Omitted entirely on a protected dataset, where it would only ever
              return 403. */}
          {readOnly ? null : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink-soft transition-colors hover:border-caution/40 hover:text-caution"
            >
              <Trash2 size={14} aria-hidden="true" />
              Delete dataset
            </button>
          )}
        </div>
      </div>

      {/* --- Provenance --------------------------------------------------- */}
      <section className="rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
        <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">Analysis</h2>

        {provenance ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Analyzer" value={provenance.title} hint={provenance.detail} />
            <Metric label="Analysis version" value={data.analysis_version ?? '—'} />
            <Metric
              label="Completed"
              value={data.finished_at ? formatDateTime(data.finished_at) : '—'}
            />
            <Metric
              label="Mean model confidence"
              value={formatConfidence(data.average_model_confidence)}
              hint="The model's own probability, not a measure of correctness"
            />
          </div>
        ) : (
          <p className="mt-2 text-sm text-ink-soft">{status.description}</p>
        )}

        {data.status === 'failed' && data.error_message ? (
          <p
            role="status"
            className="mt-3 rounded-md border border-caution/25 bg-caution-soft px-3 py-2 text-sm leading-relaxed text-caution"
          >
            {data.error_message}
          </p>
        ) : null}

        {canAnalyze ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={isAnalyzing || !analyzerReady}
              className="inline-flex items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {data.status === 'failed' ? (
                <RotateCcw size={14} aria-hidden="true" />
              ) : (
                <Play size={14} aria-hidden="true" />
              )}
              {isAnalyzing
                ? 'Analyzing…'
                : data.status === 'failed'
                  ? 'Retry analysis'
                  : 'Analyze responses'}
            </button>
            <p className="text-xs text-ink-muted">
              {analyzerReady
                ? `Runs the ${config.data.is_deterministic_demo ? 'deterministic demo analyzer' : `local model (${config.data.model})`}. Nothing is sent to a hosted service.`
                : 'The analyzer is not configured, so analysis is unavailable.'}
            </p>
          </div>
        ) : null}

        {data.status === 'succeeded' ? (
          <p className="mt-4 text-xs leading-relaxed text-ink-muted">
            Sentiment is probabilistic and this dataset is analysed once. Re-running would replace
            the labels a reviewer has been correcting, so it is deliberately not offered — import
            the file again to produce a fresh dataset.
          </p>
        ) : null}
      </section>

      {readOnly ? <ReadOnlyNotice action="Editing this dataset" /> : null}

      {actionError ? <ErrorState message={actionError} /> : null}

      {/* --- Results ------------------------------------------------------ */}
      {data.status === 'succeeded' ? (
        <>
          <section className="rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
                Sentiment distribution
              </h2>
              <p className="text-xs text-ink-muted">
                {data.total_responses} response{data.total_responses === 1 ? '' : 's'} ·{' '}
                {data.corrected_count} human-reviewed
              </p>
            </div>

            <div className="mt-4 grid gap-6 lg:grid-cols-2">
              <div>
                <h3 className="text-xs font-medium tracking-wide text-ink-soft uppercase">
                  Model result
                </h3>
                <p className="mt-0.5 mb-3 text-xs text-ink-muted">
                  What the analyzer produced. Never modified by a correction.
                </p>
                <SentimentDistribution
                  distribution={data.model_distribution}
                  total={data.total_responses}
                  kind="Model"
                  compact
                />
              </div>

              <div>
                <h3 className="text-xs font-medium tracking-wide text-ink-soft uppercase">
                  Effective result
                </h3>
                <p className="mt-0.5 mb-3 text-xs text-ink-muted">
                  The model result as corrected by a reviewer.
                </p>
                <SentimentDistribution
                  distribution={data.effective_distribution}
                  total={data.total_responses}
                  kind="Effective"
                  compact
                />
              </div>
            </div>

            <p className="mt-5 flex items-start gap-2 rounded-md border border-accent/20 bg-accent-soft p-3 text-xs leading-relaxed text-ink-soft">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <span>
                {corrected ? (
                  <>
                    <strong className="font-medium text-ink">
                      The two distributions differ because {data.corrected_count} response
                      {data.corrected_count === 1 ? ' has' : 's have'} been corrected.
                    </strong>{' '}
                    The model&rsquo;s own labels are unchanged and still stored — a correction moves
                    the effective result only, and does not train or alter the model.
                  </>
                ) : (
                  <>
                    <strong className="font-medium text-ink">No corrections yet,</strong> so the
                    effective result equals the model result. Correcting a response records a
                    reviewer&rsquo;s judgement beside the model&rsquo;s label without replacing it.
                  </>
                )}
              </span>
            </p>
          </section>

          {/* --- Review ---------------------------------------------------- */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
                Response review
              </h2>
              <p className="text-xs text-ink-muted">
                Showing {shown.length} of {filtered.length}
                {filter ? ` filtered` : ''} · {responses.length} total
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3">
              <span id="survey-filter-label" className="text-xs font-medium text-ink-soft">
                Filter by effective sentiment:
              </span>
              <div role="group" aria-labelledby="survey-filter-label" className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setFilter('')
                    setVisible(PAGE_SIZE)
                  }}
                  aria-pressed={filter === ''}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    filter === ''
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ink'
                  }`}
                >
                  All
                </button>
                {SENTIMENT_LABELS.map((label) => {
                  const { label: text } = sentimentPresentation(label)
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        setFilter(label)
                        setVisible(PAGE_SIZE)
                      }}
                      aria-pressed={filter === label}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        filter === label
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ink'
                      }`}
                    >
                      {text} ({data.effective_distribution[label]})
                    </button>
                  )
                })}
              </div>
              <p className="w-full text-xs text-ink-muted">
                Effective sentiment — a human correction wins over the model&rsquo;s label, matching
                how the API filters.
              </p>
            </div>

            {filtered.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No responses match this filter"
                description="Every response is still stored and counted; only this view is filtered."
              />
            ) : (
              <>
                <ul className="space-y-3">
                  {shown.map((response) => (
                    <SurveyResponseCard
                      key={response.id}
                      response={response}
                      readOnly={readOnly}
                      isSaving={savingId === response.id}
                      disabled={Boolean(savingId) && savingId !== response.id}
                      onCorrect={(sentiment) =>
                        withRefresh(
                          () => api.correctSurveySentiment(datasetId, response.id, sentiment),
                          response.id,
                        )
                      }
                      onClear={() =>
                        withRefresh(
                          () => api.clearSurveySentiment(datasetId, response.id),
                          response.id,
                        )
                      }
                    />
                  ))}
                </ul>

                {shown.length < filtered.length ? (
                  <button
                    type="button"
                    onClick={() => setVisible((current) => current + PAGE_SIZE)}
                    className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
                  >
                    Show {Math.min(PAGE_SIZE, filtered.length - shown.length)} more of{' '}
                    {filtered.length}
                  </button>
                ) : null}
              </>
            )}
          </section>
        </>
      ) : null}

      {confirmingDelete ? (
        <ConfirmDialog
          open
          title={`Delete “${data.name}”?`}
          description="This permanently removes the imported responses, analysis results, and human corrections."
          confirmLabel="Delete dataset"
          onConfirm={handleDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      ) : null}

      {data.status === 'pending' || data.status === 'failed' ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
            Imported responses
          </h2>
          <p className="text-xs text-ink-muted">
            {responses.length} response{responses.length === 1 ? '' : 's'} stored and validated. No
            sentiment has been assigned.
          </p>
          <ul className="space-y-3">
            {responses.slice(0, visible).map((response) => (
              <SurveyResponseCard
                key={response.id}
                response={response}
                onCorrect={() => {}}
                onClear={() => {}}
              />
            ))}
          </ul>
          {responses.length > visible ? (
            <button
              type="button"
              onClick={() => setVisible((current) => current + PAGE_SIZE)}
              className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
            >
              Show {Math.min(PAGE_SIZE, responses.length - visible)} more of {responses.length}
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
