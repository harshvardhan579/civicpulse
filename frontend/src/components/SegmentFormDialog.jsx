import { useState } from 'react'

import { fromRows, toRows } from '../lib/listFields'
import Dialog from './Dialog'
import DynamicListField from './DynamicListField'

/**
 * Create/edit dialog for a synthetic audience segment. The caller is
 * expected to mount this only while it should be visible (e.g.
 * `{target ? <SegmentFormDialog .../> : null}`) rather than keeping it
 * mounted with a toggling `open` prop — that way every open starts from a
 * clean draft instead of showing a stale value or error from a previous
 * attempt.
 *
 * @param {{
 *   initialValues?: object,
 *   onClose: () => void,
 *   onSubmit: (payload: object) => Promise<void>,
 * }} props initialValues is an `AudienceSegmentResponse` in edit mode, or
 *   omitted to create.
 */
export default function SegmentFormDialog({ initialValues, onClose, onSubmit }) {
  const isEdit = Boolean(initialValues)
  const [name, setName] = useState(initialValues?.name ?? '')
  const [perspective, setPerspective] = useState(initialValues?.perspective ?? '')
  const [priorities, setPriorities] = useState(() => toRows(initialValues?.priorities))
  const [concerns, setConcerns] = useState(() => toRows(initialValues?.concerns))
  const [informationNeeds, setInformationNeeds] = useState(() =>
    toRows(initialValues?.information_needs),
  )
  const [error, setError] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    if (isSubmitting) return
    setIsSubmitting(true)
    setError(null)
    try {
      await onSubmit({
        name,
        perspective,
        priorities: fromRows(priorities),
        concerns: fromRows(concerns),
        information_needs: fromRows(informationNeeds),
      })
    } catch (caught) {
      setError(caught?.message ?? 'That segment could not be saved.')
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={isEdit ? 'Edit audience segment' : 'Add audience segment'}
      description="A synthetic perspective invented for this campaign — never a real or identifiable person."
      widthClassName="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="segment-name" className="text-sm font-medium text-ink">
            Name
          </label>
          <input
            id="segment-name"
            type="text"
            required
            minLength={3}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Daily Transit Riders"
            className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
          />
        </div>

        <div>
          <label htmlFor="segment-perspective" className="text-sm font-medium text-ink">
            Perspective
          </label>
          <textarea
            id="segment-perspective"
            required
            minLength={10}
            maxLength={1000}
            rows={3}
            value={perspective}
            onChange={(event) => setPerspective(event.target.value)}
            placeholder="Synthetic perspective: residents who rely on public transit for most weekday trips…"
            className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
          />
        </div>

        <DynamicListField
          label="Priorities"
          description="What this synthetic audience wants prioritized."
          rows={priorities}
          onChange={setPriorities}
          maxItems={8}
          placeholder="e.g. Reliable weekday service"
        />
        <DynamicListField
          label="Concerns"
          description="What this synthetic audience worries about."
          rows={concerns}
          onChange={setConcerns}
          maxItems={8}
          placeholder="e.g. Cost of fare increases"
        />
        <DynamicListField
          label="Information needs"
          description="What this synthetic audience wants to know."
          rows={informationNeeds}
          onChange={setInformationNeeds}
          maxItems={8}
          placeholder="e.g. Timeline for route changes"
        />

        {error ? (
          <p role="alert" className="text-sm text-caution">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="rounded-md focus-on-fill bg-accent px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? 'Saving…' : isEdit ? 'Save changes' : 'Add segment'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
