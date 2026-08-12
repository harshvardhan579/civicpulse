import { useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import Chip from '../components/Chip'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import MessageBriefReview from '../components/MessageBriefReview'
import MessageRunRegisterItem from '../components/MessageRunRegisterItem'
import ProviderBadge from '../components/ProviderBadge'
import ReadOnlyNotice from '../components/ReadOnlyNotice'
import { api } from '../lib/api'
import { CHANNEL_LABELS, OBJECTIVE_LABELS } from '../lib/messageStudio'
import { isReadOnly } from '../lib/protection'
import { useApiResource } from '../lib/useApiResource'

const GUIDANCE_MAX = 500

/** Shared control treatment: a 3:1 boundary and a 44px target on every input. */
const CONTROL =
  'min-h-11 w-full rounded-sm border border-control-line bg-elevated px-3 py-2 text-sm text-ink transition-colors duration-(--motion-control) hover:border-ink-muted focus:border-accent'

/**
 * One titled group of related controls.
 *
 * A real `<fieldset>` with a `<legend>`, so the grouping is announced and not
 * merely drawn — the same treatment the campaign form uses, kept flat on
 * purpose. Nesting fieldsets would prepend two legends to every control's
 * accessible name in some screen readers.
 */
function StudioSection({ title, description, describedBy, children }) {
  return (
    <fieldset className="border-t border-line pt-6" aria-describedby={describedBy}>
      <legend className="float-left w-full pb-0.5 font-serif text-lg font-normal tracking-tight text-ink">
        {title}
      </legend>
      {description ? (
        <div className="clear-left max-w-(--measure-prose) pb-4">{description}</div>
      ) : (
        <div className="clear-left pb-4" />
      )}
      <div className="space-y-5">{children}</div>
    </fieldset>
  )
}

/**
 * Message Studio: a campaign-scoped authoring desk.
 *
 * **One form, read top to bottom.** Confirm the campaign, choose the synthetic
 * audiences, set the instructions, read the brief back, generate. There is no
 * stepper and no wizard, because nothing here is sequential in the sense a
 * stepper promises — every field stays editable until the moment of submission,
 * and drawing five numbered stages over one short form would be theatre.
 *
 * **Single column, deliberately.** The available body is roughly 712px at
 * 1024px once the navigation rail is accounted for; putting the brief review
 * in a side rail would squeeze the form exactly where it is already tightest,
 * and would break the reading sequence the page depends on. The register of
 * past runs sits below the form, at the same measure — see the container
 * comment for why it is not run out to the full body width.
 */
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
  const [segmentError, setSegmentError] = useState(null)
  const [submitError, setSubmitError] = useState(null)
  const [isRunning, setIsRunning] = useState(false)
  const segmentGroupRef = useRef(null)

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
  // previous campaign — those ids would be rejected by the backend and, worse,
  // would be *this* campaign's request carrying another campaign's audiences.
  // Channel, objective, variant count and guidance are intentionally kept:
  // none of them references a campaign, so discarding them would lose typed
  // work for no safety gain. Applied during render, comparing against the
  // previous value in state, per the pattern established in Phase 1.
  const [lastCampaignId, setLastCampaignId] = useState(campaignId)
  if (lastCampaignId !== campaignId) {
    setLastCampaignId(campaignId)
    setSegmentIds([])
    setSegmentError(null)
    setSubmitError(null)
  }

  const settings = config.data
  // `campaign` here is the full detail payload, which carries `protection`.
  const readOnly = isReadOnly(campaign.data)
  const maxSegments = settings?.max_segments_per_run ?? 3
  const maxVariants = settings?.max_variants_per_segment ?? 2
  // No local default. `max_segments_per_run` and `max_variants_per_segment`
  // fall back because they bound *controls* and a wrong bound is corrected the
  // moment config lands. This one is printed as a statement of fact about the
  // backend, so when config has not reported it there is nothing truthful to
  // say and the clause is omitted instead of guessed.
  const maxProviderCalls =
    typeof settings?.max_provider_calls_per_run === 'number'
      ? settings.max_provider_calls_per_run
      : null
  const configured = settings?.configured === true
  const segments = campaign.data?.segments ?? []
  const totalVariants = segmentIds.length * variantsPerSegment
  const selectedNames = segments
    .filter((segment) => segmentIds.includes(segment.id))
    .map((segment) => segment.name)

  function toggleSegment(id) {
    setSegmentError(null)
    setSegmentIds((current) =>
      current.includes(id)
        ? current.filter((existing) => existing !== id)
        : // Already at the cap: the control is disabled, so this is a guard,
          // not a path a person can take. It also makes a duplicate id
          // impossible — membership is checked before anything is appended.
          current.length >= maxSegments
          ? current
          : [...current, id],
    )
  }

  async function handleSubmit(event) {
    event.preventDefault()
    // Guards the second press of a button that is already disabled, and the
    // Enter key in a text field while a request is in flight.
    if (isRunning) return

    // The only rule the form itself can break. The maximum is enforced
    // structurally by disabling the remaining checkboxes, and duplicates are
    // impossible by construction, so neither is re-checked here.
    if (segmentIds.length === 0) {
      setSegmentError('Select at least one audience segment before generating drafts.')
      setSubmitError(null)
      segmentGroupRef.current?.querySelector('input[type="checkbox"]:not(:disabled)')?.focus()
      return
    }

    setSegmentError(null)
    setSubmitError(null)
    setIsRunning(true)
    try {
      const run = await api.createMessageRun(campaignId, {
        segment_ids: segmentIds,
        channel,
        objective,
        variants_per_segment: variantsPerSegment,
        // Omitted entirely rather than sent as `''`: the request model is
        // `extra="forbid"` with a 1–500 character constraint, so a blank
        // string is a validation failure, not "no guidance".
        ...(guidance.trim() ? { guidance: guidance.trim() } : {}),
      })
      navigate(`/messages/runs/${run.id}`)
    } catch (caught) {
      // Every entered value is left exactly as it was, so a recoverable
      // failure costs a second press and not the whole configuration.
      setSubmitError(caught?.message ?? 'That run could not be started.')
      setIsRunning(false)
    }
  }

  const campaignReady = campaignId !== '' && campaign.status === 'ready' && campaign.data !== null
  const canConfigure = campaignReady && !readOnly && segments.length > 0

  return (
    /*
      One column at one measure. The register of past runs is capped to the
      same width as the form rather than running the full body: a page that
      mixes an 832px form with a 1180px register has two different right edges
      and reads as two pages stacked. Wide-screen space is left as margin, the
      way the campaign form already leaves it.
    */
    <div className="max-w-[52rem] space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">Message Studio</h1>
          <p className="mt-1 max-w-(--measure-prose) text-sm leading-relaxed text-ink-soft">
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
          className="rounded-sm border-l-2 border-caution bg-caution-soft px-3 py-2.5 text-sm text-ink-soft"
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

      {/*
        One form for every width. A separate mobile layout would put each
        control in the document twice, which is worse for assistive technology
        than either layout is on its own.
      */}
      <form onSubmit={handleSubmit} className="space-y-7">
        <StudioSection
          title="Campaign"
          description={
            <p className="text-sm text-ink-soft">
              Every fact the drafts may use comes from this stored brief. The studio adds nothing to
              it.
            </p>
          }
        >
          {campaigns.status === 'loading' ? <LoadingState label="Loading campaigns…" /> : null}
          {campaigns.status === 'error' ? (
            <ErrorState message={campaigns.error} onRetry={campaigns.refresh} />
          ) : null}

          {campaigns.status === 'ready' && campaigns.data.items.length === 0 ? (
            <p className="text-sm leading-relaxed text-ink-soft">
              There are no campaigns yet. The studio works from a stored brief, so{' '}
              <Link
                to="/campaigns/new"
                className="font-medium text-accent underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:decoration-accent"
              >
                create a fictional campaign
              </Link>{' '}
              first.
            </p>
          ) : null}

          {campaigns.status === 'ready' && campaigns.data.items.length > 0 ? (
            <>
              <div>
                <label
                  htmlFor="studio-campaign"
                  className="block text-sm font-medium text-ink"
                >
                  Select a campaign
                </label>
                <select
                  id="studio-campaign"
                  value={campaignId}
                  onChange={(event) => {
                    const next = event.target.value
                    setSearchParams(next ? { campaign: next } : {}, { replace: true })
                  }}
                  className={`${CONTROL} mt-1.5`}
                >
                  <option value="">Choose a fictional campaign…</option>
                  {campaigns.data.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </div>

              {campaignId && campaign.status === 'loading' ? (
                <LoadingState label="Loading campaign brief…" />
              ) : null}
              {campaignId && campaign.status === 'error' ? (
                <ErrorState message={campaign.error} onRetry={campaign.refresh} />
              ) : null}

              {campaignReady ? (
                <div className="border-l-2 border-line-strong pl-3">
                  <p className="text-sm font-medium break-words text-ink">
                    {campaign.data.title}
                  </p>
                  <p className="mt-0.5 text-xs break-words text-ink-muted">
                    {campaign.data.issue_area} · {campaign.data.jurisdiction} ·{' '}
                    <span className="tabular">{segments.length}</span> synthetic segment
                    {segments.length === 1 ? '' : 's'}
                  </p>
                  <p className="mt-2 max-w-(--measure-prose) text-sm leading-relaxed break-words text-ink-soft">
                    {campaign.data.objective}
                  </p>
                  <Link
                    to={`/campaigns/${campaign.data.id}`}
                    className="mt-2 inline-block text-xs font-medium text-accent underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:decoration-accent"
                  >
                    View the full brief
                  </Link>
                </div>
              ) : null}

              {campaigns.status === 'ready' && !campaignId ? (
                <p className="text-sm text-ink-soft">
                  Choose a campaign above to configure a run.
                </p>
              ) : null}
            </>
          ) : null}
        </StudioSection>

        {campaignReady && readOnly ? <ReadOnlyNotice action="Generating messages" /> : null}

        {campaignReady && !readOnly ? (
          <StudioSection
            title={
              <>
                Audience segments{' '}
                <span className="tabular font-sans text-sm font-normal text-ink-muted">
                  ({segmentIds.length}/{maxSegments} selected)
                </span>
              </>
            }
            describedBy={
              segmentError ? 'studio-segments-hint studio-segments-error' : 'studio-segments-hint'
            }
            description={
              <p id="studio-segments-hint" className="text-sm text-ink-soft">
                Each selected synthetic perspective receives its own variants. Choose between one
                and {maxSegments}.
              </p>
            }
          >
            {segments.length === 0 ? (
              <p className="text-sm leading-relaxed text-ink-soft">
                This campaign has no audience segments yet. The studio generates one set of
                variants per synthetic audience, so{' '}
                <Link
                  to={`/campaigns/${campaign.data.id}`}
                  className="font-medium text-accent underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:decoration-accent"
                >
                  add at least one segment
                </Link>{' '}
                to the campaign first.
              </p>
            ) : (
              <>
                <div ref={segmentGroupRef} className="grid gap-2 sm:grid-cols-2">
                  {/*
                    Rendered in the order the API returned them. No sort: the
                    campaign detail payload establishes the order, and
                    re-ordering here would make the same campaign read
                    differently on two screens.
                  */}
                  {segments.map((segment) => {
                    const checked = segmentIds.includes(segment.id)
                    const atLimit = !checked && segmentIds.length >= maxSegments
                    return (
                      <label
                        key={segment.id}
                        className={`flex min-w-0 items-start gap-2.5 rounded-sm border p-3 transition-colors duration-(--motion-control) ${
                          checked
                            ? 'border-accent bg-accent-soft'
                            : atLimit
                              ? 'cursor-not-allowed border-line bg-surface-muted text-ink-muted'
                              : 'cursor-pointer border-control-line bg-elevated hover:border-ink-muted'
                        }`}
                      >
                        {/*
                          A native checkbox. Selection is carried by the tick
                          itself — a shape, not a hue — so the tonal wash and
                          the accent border are reinforcement rather than the
                          only signal.
                        */}
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={atLimit}
                          onChange={() => toggleSegment(segment.id)}
                          className="mt-0.5 size-4 shrink-0 accent-accent"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium break-words text-ink">
                            {segment.name}
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed break-words text-ink-muted">
                            {segment.perspective}
                          </span>
                        </span>
                      </label>
                    )
                  })}
                </div>

                {segmentIds.length >= maxSegments ? (
                  <p className="text-xs text-ink-muted">
                    The maximum of {maxSegments} is selected. Clear one to choose a different
                    segment.
                  </p>
                ) : null}

                {segmentError ? (
                  <p
                    id="studio-segments-error"
                    role="alert"
                    className="text-sm font-medium text-caution"
                  >
                    {segmentError}
                  </p>
                ) : null}
              </>
            )}
          </StudioSection>
        ) : null}

        {canConfigure ? (
          <StudioSection
            title="Message instructions"
            description={
              <p className="text-sm text-ink-soft">
                How the drafts should be shaped. These are the only instructions the request
                carries.
              </p>
            }
          >
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="studio-channel" className="block text-sm font-medium text-ink">
                  Channel
                </label>
                <select
                  id="studio-channel"
                  value={channel}
                  onChange={(event) => setChannel(event.target.value)}
                  className={`${CONTROL} mt-1.5`}
                >
                  {(settings?.channels ?? []).map((value) => (
                    <option key={value} value={value}>
                      {CHANNEL_LABELS[value] ?? value}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="studio-objective" className="block text-sm font-medium text-ink">
                  Message objective
                </label>
                <select
                  id="studio-objective"
                  value={objective}
                  onChange={(event) => setObjective(event.target.value)}
                  className={`${CONTROL} mt-1.5`}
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
              <label htmlFor="studio-variants" className="block text-sm font-medium text-ink">
                Variants per segment
              </label>
              <p id="studio-variants-hint" className="mt-0.5 text-xs text-ink-muted">
                How many alternative drafts each selected segment receives.
              </p>
              <select
                id="studio-variants"
                aria-describedby="studio-variants-hint"
                value={variantsPerSegment}
                onChange={(event) => setVariantsPerSegment(Number(event.target.value))}
                className={`${CONTROL} mt-1.5 max-w-xs`}
              >
                {Array.from({ length: maxVariants }, (_, index) => index + 1).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="studio-guidance" className="block text-sm font-medium text-ink">
                Creative guidance <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <p id="studio-guidance-hint" className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                Steers <strong className="font-semibold">tone and emphasis only</strong>. It is
                never treated as factual evidence — facts come exclusively from the stored brief.
              </p>
              <textarea
                id="studio-guidance"
                rows={3}
                maxLength={GUIDANCE_MAX}
                aria-describedby="studio-guidance-hint studio-guidance-count"
                value={guidance}
                onChange={(event) => setGuidance(event.target.value)}
                placeholder="e.g. Keep it plain and practical; lead with the timeline."
                className={`${CONTROL} mt-2 placeholder:text-ink-muted`}
              />
              <p id="studio-guidance-count" className="tabular mt-1 text-xs text-ink-muted">
                {guidance.length}/{GUIDANCE_MAX} characters
              </p>
            </div>
          </StudioSection>
        ) : null}

        {canConfigure ? (
          <MessageBriefReview
            campaignTitle={campaign.data.title}
            segmentNames={selectedNames}
            channelLabel={CHANNEL_LABELS[channel] ?? channel}
            objectiveLabel={OBJECTIVE_LABELS[objective] ?? objective}
            variantsPerSegment={variantsPerSegment}
            totalVariants={totalVariants}
            guidance={guidance}
          />
        ) : null}

        {canConfigure ? (
          <div className="space-y-4 border-t border-line pt-5">
            {submitError ? (
              <p role="alert" className="text-sm font-medium break-words text-caution">
                {submitError}
              </p>
            ) : null}

            {/*
              An ordinary block in the flow, never a fixed bar. A pinned
              action bar is exactly the element that ends up covering the
              validation message it caused.
            */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-soft">
                <Chip tone="accent">
                  {totalVariants} variant{totalVariants === 1 ? '' : 's'}
                </Chip>{' '}
                <span className="tabular ml-1 text-xs text-ink-muted">
                  {segmentIds.length} segment{segmentIds.length === 1 ? '' : 's'} ×{' '}
                  {variantsPerSegment}
                  {maxProviderCalls === null
                    ? null
                    : ` · at most ${maxProviderCalls} provider calls`}
                </span>
              </p>
              {configured ? (
                <button
                  type="submit"
                  disabled={isRunning}
                  aria-busy={isRunning}
                  className="inline-flex min-h-11 items-center gap-2 rounded-sm action-filled px-4 py-2 text-sm font-medium transition-colors duration-(--motion-control) disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isRunning ? 'Running the bounded workflow…' : 'Generate and evaluate'}
                </button>
              ) : null}
            </div>

            {isRunning ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-sm border-l-2 border-accent bg-accent-soft px-3 py-2.5 text-sm text-ink-soft"
              >
                <p className="font-medium text-ink">Running the bounded workflow…</p>
                <p className="mt-1 text-xs leading-relaxed">
                  Generation, critique, and — only if the critic or the claim check flags something
                  — one revision pass. This request is synchronous, so the completed trace appears
                  when the workflow finishes; there are no live stage updates.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </form>

      {/* --- Run history ---------------------------------------------------- */}
      {campaignId ? (
        <section aria-labelledby="studio-runs-heading" className="pt-1">
          <h2
            id="studio-runs-heading"
            className="font-serif text-lg font-normal tracking-tight text-ink"
          >
            Recent runs
          </h2>
          <p className="mt-0.5 max-w-(--measure-prose) text-sm text-ink-soft">
            This campaign&rsquo;s runs, newest first, in the order the API returned them.
          </p>

          <div className="mt-4">
            {runs.status === 'loading' ? <LoadingState label="Loading run history…" /> : null}
            {runs.status === 'error' ? (
              <ErrorState message={runs.error} onRetry={runs.refresh} />
            ) : null}
            {runs.status === 'ready' && runs.data && runs.data.items.length === 0 ? (
              <p className="border-t border-line px-1 py-4 text-sm text-ink-soft">
                No runs recorded for this campaign yet.
              </p>
            ) : null}
            {runs.status === 'ready' && runs.data && runs.data.items.length > 0 ? (
              /*
                An ordered list, because the order carries meaning: the backend
                sorts by `created_at DESC, id DESC`, which is both newest-first
                and deterministic for runs sharing a timestamp. Nothing is
                sorted or reversed here and the response array is never mutated
                in place.
              */
              <ol className="border-t border-line">
                {runs.data.items.map((run) => (
                  <MessageRunRegisterItem key={run.id} run={run} />
                ))}
              </ol>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  )
}
