import { useState } from 'react'
import { ClipboardList, Upload } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import ImportSurveyDialog from '../components/ImportSurveyDialog'
import LoadingState from '../components/LoadingState'
import SurveyAnalyzerBadge from '../components/SurveyAnalyzerBadge'
import SurveyDatasetCard from '../components/SurveyDatasetCard'
import { api } from '../lib/api'
import { useApiResource } from '../lib/useApiResource'
import ReadOnlyNotice from '../components/ReadOnlyNotice'
import { isReadOnly } from '../lib/protection'

/**
 * The Survey Intelligence workspace.
 *
 * One canonical surface, with the campaign in the query string — the same
 * arrangement the Message Studio uses, and for the same reasons: the backend's
 * dataset endpoints are campaign-scoped, the selection survives a reload, and
 * a campaign can deep-link straight into its own datasets without a second
 * implementation of this page existing anywhere.
 */
export default function SurveyWorkspace() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const campaignId = searchParams.get('campaign') ?? ''

  const [importOpen, setImportOpen] = useState(false)
  const [analyzingId, setAnalyzingId] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [notice, setNotice] = useState(null)

  const config = useApiResource('survey:config', (signal) => api.getSurveyConfig({ signal }))
  const campaigns = useApiResource('survey:campaigns', (signal) =>
    api.listCampaigns({ limit: 100, signal }),
  )
  const datasets = useApiResource(
    campaignId ? `survey:datasets:${campaignId}` : 'survey:datasets:none',
    (signal) =>
      campaignId ? api.listSurveyDatasets(campaignId, { limit: 50, signal }) : Promise.resolve(null),
  )

  // Switching campaigns invalidates anything said about the previous one.
  const [lastCampaignId, setLastCampaignId] = useState(campaignId)
  if (lastCampaignId !== campaignId) {
    setLastCampaignId(campaignId)
    setActionError(null)
    setNotice(null)
  }

  const settings = config.data
  const analyzerReady = settings?.configured === true
  const campaign = campaigns.data?.items?.find((item) => item.id === campaignId) ?? null
  // The list already carries `protection`, so no extra request is needed here.
  const readOnly = isReadOnly(campaign)

  async function handleAnalyze(dataset) {
    if (analyzingId) return
    setAnalyzingId(dataset.id)
    setActionError(null)
    setNotice(null)
    try {
      await api.analyzeSurveyDataset(dataset.id)
      // The server's result is authoritative; refetch rather than patch state.
      datasets.refresh()
      navigate(`/surveys/datasets/${dataset.id}`)
    } catch (caught) {
      setActionError(caught?.message ?? 'That analysis could not be started.')
      datasets.refresh()
    } finally {
      setAnalyzingId(null)
    }
  }

  function handleImported(result) {
    setImportOpen(false)
    setNotice(
      `Imported ${result.imported_responses} response${
        result.imported_responses === 1 ? '' : 's'
      } as “${result.dataset.name}”. It is pending — run the analysis when you are ready.`,
    )
    datasets.refresh()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">Survey Intelligence</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-soft">
            Import synthetic civic feedback, estimate sentiment with a versioned analyzer, and
            preserve human corrections{' '}
            <strong className="font-semibold text-ink">without overwriting the model output</strong>
            . Import and analysis are separate steps.
          </p>
        </div>
        <SurveyAnalyzerBadge config={settings} />
      </div>

      {config.status === 'loading' ? <LoadingState label="Checking analyzer configuration…" /> : null}
      {config.status === 'error' ? (
        <ErrorState message={config.error} onRetry={config.refresh} />
      ) : null}

      {config.status === 'ready' && !analyzerReady ? (
        <div
          role="status"
          className="rounded-lg border border-caution/25 bg-caution-soft p-4 text-sm text-ink-soft"
        >
          <p className="font-medium text-ink">The sentiment analyzer is not configured.</p>
          <p className="mt-1 leading-relaxed">
            Set <code className="font-mono text-xs">SURVEY_ANALYZER_PROVIDER=fake</code> for the
            deterministic demo analyzer, or{' '}
            <code className="font-mono text-xs">SURVEY_ANALYZER_PROVIDER=huggingface</code> to run
            the local transformer. Importing still works; analysis is disabled until then, and
            existing results remain fully readable.
          </p>
        </div>
      ) : null}

      {/* --- Campaign selection ------------------------------------------- */}
      <section className="rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
        <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">Campaign</h2>

        {campaigns.status === 'loading' ? <LoadingState label="Loading campaigns…" /> : null}
        {campaigns.status === 'error' ? (
          <ErrorState message={campaigns.error} onRetry={campaigns.refresh} />
        ) : null}

        {campaigns.status === 'ready' ? (
          <>
            <label htmlFor="survey-campaign" className="sr-only">
              Select a campaign
            </label>
            <select
              id="survey-campaign"
              value={campaignId}
              onChange={(event) => {
                const next = event.target.value
                setSearchParams(next ? { campaign: next } : {}, { replace: true })
              }}
              className="mt-3 w-full max-w-xl rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
            >
              <option value="">Choose a fictional campaign…</option>
              {campaigns.data.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>

            {campaign ? (
              <div className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-md border border-line bg-surface-muted p-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{campaign.title}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {campaign.issue_area} · {campaign.jurisdiction}
                  </p>
                </div>
                {readOnly ? null : (
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                  >
                    <Upload size={14} aria-hidden="true" />
                    Import CSV
                  </button>
                )}
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {readOnly ? <ReadOnlyNotice action="Importing" /> : null}

      {notice ? (
        <p
          role="status"
          className="rounded-lg border border-positive/25 bg-positive-soft px-4 py-3 text-sm leading-relaxed text-positive"
        >
          {notice}
        </p>
      ) : null}
      {actionError ? <ErrorState message={actionError} /> : null}

      {/* --- Datasets ------------------------------------------------------ */}
      {campaignId ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
            Survey datasets
          </h2>

          {datasets.status === 'loading' ? <LoadingState label="Loading datasets…" /> : null}
          {datasets.status === 'error' ? (
            <ErrorState message={datasets.error} onRetry={datasets.refresh} />
          ) : null}

          {datasets.status === 'ready' && datasets.data ? (
            datasets.data.items.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="No survey datasets yet"
                description="Import a CSV of synthetic responses to get started. Analysis is a separate, explicit step afterwards."
                action={
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                  >
                    <Upload size={14} aria-hidden="true" />
                    Import CSV
                  </button>
                }
              />
            ) : (
              <ul className="space-y-3">
                {datasets.data.items.map((dataset) => (
                  <SurveyDatasetCard
                    key={dataset.id}
                    dataset={dataset}
                    onAnalyze={handleAnalyze}
                    isAnalyzing={analyzingId === dataset.id}
                    canAnalyze={analyzerReady && !analyzingId && !readOnly}
                    readOnly={readOnly}
                  />
                ))}
              </ul>
            )
          ) : null}
        </section>
      ) : (
        <EmptyState
          icon={ClipboardList}
          title="Select a campaign"
          description="Survey datasets belong to a campaign, so choose one above to see its imported responses and results."
        />
      )}

      <ImportSurveyDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        campaign={campaign}
        config={settings}
        onImported={handleImported}
      />
    </div>
  )
}
