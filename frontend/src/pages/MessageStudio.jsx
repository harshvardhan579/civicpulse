import { useState } from 'react'
import { History, Sparkles, Users } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import Chip from '../components/Chip'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import MessageRunCard from '../components/MessageRunCard'
import ProviderBadge from '../components/ProviderBadge'
import { api } from '../lib/api'
import { CHANNEL_LABELS, OBJECTIVE_LABELS } from '../lib/messageStudio'
import { useApiResource } from '../lib/useApiResource'
import ReadOnlyNotice from '../components/ReadOnlyNotice'
import { isReadOnly } from '../lib/protection'

const GUIDANCE_MAX = 500

export default function MessageStudio() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  // The campaign is held in the URL so the studio is linkable from a campaign
  // detail page and survives a reload.
  const campaignId = searchParams.get('campaign') ?? ''

  const [segmentIds, setSegmentIds] = useState([])
  const [channel, setChannel] = useState('community_update')
  const [objective, setObjective] = useState('explain_proposal')
  const [variantsPerSegment, setVariantsPerSegment] = useState(2)
  const [guidance, setGuidance] = useState('')
  const [error, setError] = useState(null)
  const [isRunning, setIsRunning] = useState(false)

  const config = useApiResource('message-studio:config', (signal) =>
    api.getMessageStudioConfig({ signal }),
  )
  const campaigns = useApiResource('message-studio:campaigns', (signal) =>
    api.listCampaigns({ limit: 100, signal }),
  )
  const campaign = useApiResource(
    campaignId ? `message-studio:campaign:${campaignId}` : 'message-studio:campaign:none',
    (signal) => (campaignId ? api.getCampaign(campaignId, { signal }) : Promise.resolve(null)),
  )
  const runs = useApiResource(
    campaignId ? `message-studio:runs:${campaignId}` : 'message-studio:runs:none',
    (signal) =>
      campaignId ? api.listMessageRuns(campaignId, { limit: 10, signal }) : Promise.resolve(null),
  )

  // A campaign change invalidates a segment selection that belonged to the
  // previous campaign. Applied during render, comparing against the previous
  // value in state, per the pattern established in Phase 1.
  const [lastCampaignId, setLastCampaignId] = useState(campaignId)
  if (lastCampaignId !== campaignId) {
    setLastCampaignId(campaignId)
    setSegmentIds([])
    setError(null)
  }

  const settings = config.data
  // `campaign` here is the full detail payload, which carries `protection`.
  const readOnly = isReadOnly(campaign.data)
  const maxSegments = settings?.max_segments_per_run ?? 3
  const maxVariants = settings?.max_variants_per_segment ?? 2
  const configured = settings?.configured === true
  const segments = campaign.data?.segments ?? []
  const totalVariants = segmentIds.length * variantsPerSegment

  function toggleSegment(id) {
    setError(null)
    setSegmentIds((current) =>
      current.includes(id)
        ? current.filter((existing) => existing !== id)
        : current.length >= maxSegments
          ? current
          : [...current, id],
    )
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (isRunning) return

    if (segmentIds.length === 0) {
      setError('Select at least one audience segment.')
      return
    }
    if (segmentIds.length > maxSegments) {
      setError(`Select at most ${maxSegments} audience segments.`)
      return
    }

    setIsRunning(true)
    setError(null)
    try {
      const run = await api.createMessageRun(campaignId, {
        segment_ids: segmentIds,
        channel,
        objective,
        variants_per_segment: variantsPerSegment,
        ...(guidance.trim() ? { guidance: guidance.trim() } : {}),
      })
      navigate(`/messages/runs/${run.id}`)
    } catch (caught) {
      setError(caught?.message ?? 'That run could not be started.')
      setIsRunning(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">Message Studio</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-soft">
            Generate segment-specific message variants from a stored campaign brief, critique every
            variant, run a deterministic claim check, and revise flagged variants{' '}
            <strong className="font-semibold text-ink">at most once</strong> — then review the
            result yourself.
          </p>
        </div>
        <ProviderBadge config={settings} />
      </div>

      {config.status === 'loading' ? <LoadingState label="Checking AI configuration…" /> : null}
      {config.status === 'error' ? (
        <ErrorState message={config.error} onRetry={config.refresh} />
      ) : null}

      {config.status === 'ready' && !configured ? (
        <div
          role="status"
          className="rounded-lg border border-caution/25 bg-caution-soft p-4 text-sm text-ink-soft"
        >
          <p className="font-medium text-ink">The AI provider is not configured.</p>
          <p className="mt-1 leading-relaxed">
            Set <code className="font-mono text-xs">LLM_PROVIDER=fake</code> for the deterministic
            demo provider (no network call, no cost), or{' '}
            <code className="font-mono text-xs">LLM_PROVIDER=openai</code> with a key and model for
            a live provider. New runs are disabled until then; existing runs remain fully readable.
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
            <label htmlFor="studio-campaign" className="sr-only">
              Select a campaign
            </label>
            <select
              id="studio-campaign"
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

            {campaign.data ? (
              <div className="mt-4 rounded-md border border-line bg-surface-muted p-4">
                <p className="text-sm font-medium text-ink">{campaign.data.title}</p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {campaign.data.issue_area} · {campaign.data.jurisdiction} ·{' '}
                  {campaign.data.segments.length} synthetic segment
                  {campaign.data.segments.length === 1 ? '' : 's'}
                </p>
                <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                  {campaign.data.objective}
                </p>
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {/* --- Launcher ------------------------------------------------------ */}
      {campaignId && campaign.status === 'ready' && campaign.data && readOnly ? (
        <ReadOnlyNotice action="Generating messages" />
      ) : null}

      {campaignId && campaign.status === 'ready' && campaign.data && !readOnly ? (
        segments.length === 0 ? (
          <EmptyState
            icon={Users}
            title="This campaign has no audience segments"
            description="The studio generates one set of variants per synthetic audience segment. Add at least one segment to the campaign first."
          />
        ) : (
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6"
          >
            <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
              Configure the run
            </h2>

            <fieldset>
              <legend className="text-sm font-medium text-ink">
                Audience segments{' '}
                <span className="font-normal text-ink-muted">
                  ({segmentIds.length}/{maxSegments} selected)
                </span>
              </legend>
              <p className="mt-0.5 text-xs text-ink-muted">
                Each selected synthetic perspective receives its own variants.
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {segments.map((segment) => {
                  const checked = segmentIds.includes(segment.id)
                  const atLimit = !checked && segmentIds.length >= maxSegments
                  return (
                    <label
                      key={segment.id}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 transition-colors ${
                        checked
                          ? 'border-accent bg-accent-soft'
                          : atLimit
                            ? 'border-line bg-surface-muted opacity-60'
                            : 'border-line bg-surface hover:border-line-strong'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={atLimit}
                        onChange={() => toggleSegment(segment.id)}
                        className="mt-0.5 size-4 shrink-0 accent-accent"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-ink">{segment.name}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">
                          {segment.perspective}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="studio-channel" className="text-sm font-medium text-ink">
                  Channel
                </label>
                <select
                  id="studio-channel"
                  value={channel}
                  onChange={(event) => setChannel(event.target.value)}
                  className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
                >
                  {(settings?.channels ?? []).map((value) => (
                    <option key={value} value={value}>
                      {CHANNEL_LABELS[value] ?? value}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="studio-objective" className="text-sm font-medium text-ink">
                  Message objective
                </label>
                <select
                  id="studio-objective"
                  value={objective}
                  onChange={(event) => setObjective(event.target.value)}
                  className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
                >
                  {(settings?.objectives ?? []).map((value) => (
                    <option key={value} value={value}>
                      {OBJECTIVE_LABELS[value] ?? value}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="studio-variants" className="text-sm font-medium text-ink">
                Variants per segment
              </label>
              <select
                id="studio-variants"
                value={variantsPerSegment}
                onChange={(event) => setVariantsPerSegment(Number(event.target.value))}
                className="mt-1.5 w-full max-w-xs rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
              >
                {Array.from({ length: maxVariants }, (_, index) => index + 1).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="studio-guidance" className="text-sm font-medium text-ink">
                Creative guidance <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                Steers <strong className="font-semibold">tone and emphasis only</strong>. It is
                never treated as factual evidence — facts come exclusively from the stored brief.
              </p>
              <textarea
                id="studio-guidance"
                rows={2}
                maxLength={GUIDANCE_MAX}
                value={guidance}
                onChange={(event) => setGuidance(event.target.value)}
                placeholder="e.g. Keep it plain and practical; lead with the timeline."
                className="mt-2 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
              />
              <p className="mt-1 text-xs text-ink-muted">
                {guidance.length}/{GUIDANCE_MAX}
              </p>
            </div>

            {error ? (
              <p role="alert" className="text-sm text-caution">
                {error}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <p className="text-sm text-ink-soft">
                <Chip tone="accent">
                  {totalVariants} variant{totalVariants === 1 ? '' : 's'}
                </Chip>{' '}
                <span className="ml-1 text-xs text-ink-muted">
                  {segmentIds.length} segment{segmentIds.length === 1 ? '' : 's'} ×{' '}
                  {variantsPerSegment} · at most 3 provider calls
                </span>
              </p>
              {configured ? (
                <button
                  type="submit"
                  disabled={isRunning || segmentIds.length === 0 || readOnly}
                  className="inline-flex items-center gap-2 rounded-md focus-on-fill bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Sparkles size={15} aria-hidden="true" />
                  {isRunning ? 'Running the bounded workflow…' : 'Generate and evaluate'}
                </button>
              ) : null}
            </div>

            {isRunning ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-md border border-accent/25 bg-accent-soft p-3 text-sm text-ink-soft"
              >
                <p className="font-medium text-ink">Running the bounded workflow…</p>
                <p className="mt-1 text-xs leading-relaxed">
                  Generation, critique, and — only if the critic or the claim check flags something
                  — one revision pass. This request is synchronous, so the completed trace appears
                  when the workflow finishes; there are no live stage updates.
                </p>
              </div>
            ) : null}
          </form>
        )
      ) : null}

      {/* --- Run history ---------------------------------------------------- */}
      {campaignId ? (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-ink uppercase">
            <History size={15} aria-hidden="true" />
            Recent runs
          </h2>

          {runs.status === 'loading' ? <LoadingState label="Loading run history…" /> : null}
          {runs.status === 'error' ? (
            <ErrorState message={runs.error} onRetry={runs.refresh} />
          ) : null}
          {runs.status === 'ready' && runs.data && runs.data.items.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="No runs for this campaign yet"
              description="Configure a run above to generate, critique, and review your first set of message variants."
            />
          ) : null}
          {runs.status === 'ready' && runs.data && runs.data.items.length > 0 ? (
            <div className="grid gap-3">
              {runs.data.items.map((run) => (
                <MessageRunCard key={run.id} run={run} />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
