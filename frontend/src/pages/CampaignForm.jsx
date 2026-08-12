import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import DynamicListField from '../components/DynamicListField'
import ErrorState from '../components/ErrorState'
import InitialSegmentsField from '../components/InitialSegmentsField'
import LoadingState from '../components/LoadingState'
import { api } from '../lib/api'
import { serializeDraftSegments, validateDraftSegments } from '../lib/initialSegments'
import { fromRows, toRows } from '../lib/listFields'
import { useApiResource } from '../lib/useApiResource'

const STATUS_OPTIONS = [
  { value: 'draft', label: 'Draft' },
  { value: 'ready', label: 'Ready' },
  { value: 'archived', label: 'Archived' },
]

const BLANK_FIELDS = {
  title: '',
  issue_area: '',
  jurisdiction: '',
  objective: '',
  background: '',
  proposed_action: '',
  status: 'draft',
}

/**
 * A titled group of related fields.
 *
 * A real `<fieldset>` with a `<legend>`, so the grouping is announced rather
 * than merely drawn. The legend is the only place Source Serif 4 appears
 * inside the form; controls and help text stay in the interface face.
 */
function FormSection({ title, description, children }) {
  return (
    <fieldset className="border-t border-line pt-6">
      <legend className="float-left w-full pb-0.5 font-serif text-lg font-normal tracking-tight text-ink">
        {title}
      </legend>
      {description ? (
        <p className="clear-left max-w-(--measure-prose) pb-4 text-sm text-ink-soft">
          {description}
        </p>
      ) : (
        <div className="clear-left pb-4" />
      )}
      <div className="space-y-5">{children}</div>
    </fieldset>
  )
}

function TextField({ id, label, hint, value, onChange, ...inputProps }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {hint ? <p className="mt-0.5 text-xs text-ink-muted">{hint}</p> : null}
      <input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
        {...inputProps}
      />
    </div>
  )
}

function TextAreaField({ id, label, hint, value, onChange, rows = 4, ...textareaProps }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {hint ? <p className="mt-0.5 text-xs text-ink-muted">{hint}</p> : null}
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
        {...textareaProps}
      />
    </div>
  )
}

/**
 * Create/edit campaign brief. Both modes share this one route component;
 * `campaignId` (present only on `/campaigns/:campaignId/edit`) decides which.
 */
export default function CampaignForm() {
  const { campaignId } = useParams()
  const isEdit = Boolean(campaignId)
  const navigate = useNavigate()

  const {
    data: existing,
    status: loadStatus,
    error: loadError,
    refresh: retryLoad,
  } = useApiResource(isEdit ? `campaign-form:${campaignId}` : 'campaign-form:new', (signal) =>
    isEdit ? api.getCampaign(campaignId, { signal }) : Promise.resolve(null),
  )

  return (
    <div className="max-w-3xl">
      <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">
        {isEdit ? 'Edit campaign' : 'New campaign'}
      </h1>
      <p className="mt-1 text-sm text-ink-soft">
        A fictional, nonpartisan campaign brief. Every field describes a synthetic scenario
        invented for this demo.
      </p>

      <div className="mt-6">
        {isEdit && loadStatus === 'loading' ? <LoadingState label="Loading campaign…" /> : null}
        {isEdit && loadStatus === 'error' ? (
          <ErrorState message={loadError} onRetry={retryLoad} />
        ) : null}
        {!isEdit || loadStatus === 'ready' ? (
          <CampaignFormBody
            isEdit={isEdit}
            campaignId={campaignId}
            initial={existing}
            onSaved={(campaign) => navigate(`/campaigns/${campaign.id}`)}
            onCancel={() => navigate(isEdit ? `/campaigns/${campaignId}` : '/campaigns')}
          />
        ) : null}
      </div>
    </div>
  )
}

function CampaignFormBody({ isEdit, campaignId, initial, onSaved, onCancel }) {
  const [fields, setFields] = useState(() =>
    initial
      ? {
          title: initial.title,
          issue_area: initial.issue_area,
          jurisdiction: initial.jurisdiction,
          objective: initial.objective,
          background: initial.background,
          proposed_action: initial.proposed_action,
          status: initial.status,
        }
      : BLANK_FIELDS,
  )
  const [keyFacts, setKeyFacts] = useState(() => toRows(initial?.key_facts))
  const [guardrails, setGuardrails] = useState(() => toRows(initial?.guardrails))
  // Create mode only: optional audience segments submitted atomically with
  // the campaign via `CampaignCreate.segments`, rather than requiring a
  // separate trip to the detail page for a campaign's first segments. Edit
  // mode never renders or submits these — the detail page's own segment
  // management stays the single authority for an existing campaign, so a
  // segment can't be created down two different paths.
  const [initialSegments, setInitialSegments] = useState([])
  const [error, setError] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  function setField(name) {
    return (value) => setFields((current) => ({ ...current, [name]: value }))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (isSubmitting) return

    const drafts = isEdit ? [] : initialSegments
    const segmentError = validateDraftSegments(drafts)
    if (segmentError) {
      setError(segmentError)
      return
    }

    setIsSubmitting(true)
    setError(null)

    const payload = {
      ...fields,
      key_facts: fromRows(keyFacts),
      guardrails: fromRows(guardrails),
      // Omitted entirely rather than sent as `[]`, so a campaign created
      // without initial segments produces the exact same request it always did.
      ...(drafts.length > 0 ? { segments: serializeDraftSegments(drafts) } : {}),
    }

    try {
      const campaign = isEdit
        ? await api.updateCampaign(campaignId, payload)
        : await api.createCampaign(payload)
      onSaved(campaign)
    } catch (caught) {
      setError(caught?.message ?? 'That campaign could not be saved.')
      setIsSubmitting(false)
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="max-w-[52rem] space-y-8"
    >
      <FormSection
        title="Campaign identity"
        description="What this fictional brief is called, and the invented issue and place it concerns."
      >
      <TextField
        id="campaign-title"
        label="Title"
        value={fields.title}
        onChange={setField('title')}
        required
        minLength={3}
        maxLength={140}
        placeholder="Fictional Safe Routes to School Initiative — Cedar Hollow"
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          id="campaign-issue-area"
          label="Issue area"
          value={fields.issue_area}
          onChange={setField('issue_area')}
          required
          minLength={2}
          maxLength={100}
          placeholder="Public infrastructure & pedestrian safety"
        />
        <TextField
          id="campaign-jurisdiction"
          label="Jurisdiction"
          value={fields.jurisdiction}
          onChange={setField('jurisdiction')}
          required
          minLength={2}
          maxLength={140}
          placeholder="Cedar Hollow (fictional municipality)"
        />
      </div>

      <div>
        <label htmlFor="campaign-status" className="block text-sm font-medium text-ink">
          Status
        </label>
        <select
          id="campaign-status"
          value={fields.status}
          onChange={(event) => setField('status')(event.target.value)}
          className="mt-1.5 w-full max-w-xs rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      </FormSection>

      <FormSection
        title="Research brief"
        description="The narrative the Message Studio works from. Nothing here is generated; every word is yours."
      >
      <TextAreaField
        id="campaign-objective"
        label="Objective"
        hint="10–800 characters."
        rows={2}
        value={fields.objective}
        onChange={setField('objective')}
        required
        minLength={10}
        maxLength={800}
        placeholder="Reduce pedestrian risk on the three highest-incident school routes within one fictional budget cycle."
      />

      <TextAreaField
        id="campaign-background"
        label="Background"
        hint="20–3000 characters. Synthetic scenario context only."
        rows={4}
        value={fields.background}
        onChange={setField('background')}
        required
        minLength={20}
        maxLength={3000}
        placeholder="Synthetic scenario: three school-adjacent crossings in fictional Cedar Hollow lack marked crosswalks…"
      />

      <TextAreaField
        id="campaign-proposed-action"
        label="Proposed action"
        hint="20–3000 characters."
        rows={4}
        value={fields.proposed_action}
        onChange={setField('proposed_action')}
        required
        minLength={20}
        maxLength={3000}
        placeholder="Propose a phased crosswalk and signal-timing upgrade at the three highest-incident routes…"
      />

      <DynamicListField
        label="Key facts"
        description="Short, synthetic supporting facts (up to 10)."
        rows={keyFacts}
        onChange={setKeyFacts}
        maxItems={10}
        placeholder="e.g. Three crossings recorded incidents in the fictional 2025 school year"
      />

      <DynamicListField
        label="Guardrails"
        description="Bounds this brief's messaging must respect (up to 10)."
        rows={guardrails}
        onChange={setGuardrails}
        maxItems={10}
        placeholder="e.g. No partisan framing; no real incident data"
      />

      </FormSection>

      {!isEdit ? (
        <FormSection
          title="Initial audiences"
          description="Optional. Up to five synthetic audiences can be created with the campaign; more can be added afterwards."
        >
          <InitialSegmentsField segments={initialSegments} onChange={setInitialSegments} />
        </FormSection>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-caution">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-5">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-11 items-center rounded-sm border border-control-line bg-elevated px-4 py-2 text-sm font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-11 items-center rounded-sm action-filled px-4 py-2 text-sm font-medium transition-colors duration-(--motion-control) disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create campaign'}
        </button>
      </div>
    </form>
  )
}
