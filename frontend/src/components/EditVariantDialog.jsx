import { useState } from 'react'

import Dialog from './Dialog'
import { finalText } from '../lib/messageStudio'

/**
 * Edit one variant's human-facing text.
 *
 * The AI candidate is shown read-only beside the editor, because a human edit
 * never overwrites it — the backend stores `human_edited_text` as a third
 * field. Saving resets the review to pending, which is stated here rather than
 * discovered afterwards: an edited message has not been approved yet.
 *
 * Mounted only while open (the established pattern), so every edit starts from
 * the current stored text rather than a stale draft.
 *
 * @param {{variant: object, onClose: () => void, onSubmit: (text: string) => Promise<void>}} props
 */
export default function EditVariantDialog({ variant, onClose, onSubmit }) {
  const [text, setText] = useState(() => finalText(variant))
  const [error, setError] = useState(null)
  const [isSaving, setIsSaving] = useState(false)

  const unchanged = text.trim() === finalText(variant).trim()

  async function handleSubmit(event) {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    setError(null)
    try {
      await onSubmit(text.trim())
    } catch (caught) {
      setError(caught?.message ?? 'That edit could not be saved.')
      setIsSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit variant ${variant.variant_index}`}
      description="Your edit is stored separately. The AI original and any revision are preserved."
      widthClassName="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="variant-edit-text" className="text-sm font-medium text-ink">
            Message text
          </label>
          <p className="mt-0.5 text-xs text-ink-muted">
            Saving resets this variant to <strong className="font-semibold">awaiting review</strong>
            , so it can be approved again once you are happy with it.
          </p>
          <textarea
            id="variant-edit-text"
            rows={8}
            required
            minLength={40}
            maxLength={4000}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="mt-2 w-full rounded-sm border border-control-line bg-elevated px-3 py-2 text-sm leading-relaxed text-ink transition-colors duration-(--motion-control) hover:border-ink-muted focus:border-accent"
          />
        </div>

        <details className="border-t border-line pt-3">
          <summary className="cursor-pointer text-sm font-medium text-ink-soft transition-colors duration-(--motion-control) marker:text-ink-muted hover:text-ink">
            Show the AI candidate this replaces
          </summary>
          <p className="mt-2 text-sm leading-relaxed break-words whitespace-pre-line text-ink-soft">
            {variant.revised_text || variant.original_text}
          </p>
        </details>

        {error ? (
          <p role="alert" className="text-sm text-caution">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center rounded-sm border border-control-line bg-elevated px-4 py-2 text-sm font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || unchanged}
            aria-busy={isSaving}
            title={unchanged ? 'The text has not changed.' : undefined}
            className="inline-flex min-h-11 items-center rounded-sm action-filled px-4 py-2 text-sm font-medium transition-colors duration-(--motion-control) disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? 'Saving…' : 'Save edit'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
