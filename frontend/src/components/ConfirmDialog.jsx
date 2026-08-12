import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'

import Dialog from './Dialog'

/**
 * Accessible confirmation dialog for destructive actions (delete a campaign,
 * remove a segment). Built on `Dialog` rather than `window.confirm`, so it can
 * be styled consistently and closed with Escape like every other dialog here.
 *
 * @param {{
 *   open: boolean,
 *   title: string,
 *   description: string,
 *   confirmLabel?: string,
 *   onConfirm: () => Promise<void> | void,
 *   onCancel: () => void,
 * }} props
 */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete',
  onConfirm,
  onCancel,
}) {
  const [isConfirming, setIsConfirming] = useState(false)
  const [error, setError] = useState(null)

  async function handleConfirm() {
    if (isConfirming) return
    setIsConfirming(true)
    setError(null)
    try {
      await onConfirm()
    } catch (caught) {
      setError(caught?.message ?? 'That action could not be completed.')
      setIsConfirming(false)
    }
  }

  return (
    <Dialog open={open} onClose={onCancel} title={title} description={description} widthClassName="max-w-sm">
      <div className="flex items-start gap-3 rounded-md border border-caution/25 bg-caution-soft p-3">
        <TriangleAlert
          size={18}
          className="mt-0.5 shrink-0 text-caution"
          aria-hidden="true"
        />
        <p className="text-xs leading-relaxed text-caution">This action cannot be undone.</p>
      </div>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-caution">
          {error}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={isConfirming}
          className="rounded-md focus-on-fill bg-caution px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-caution/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isConfirming ? 'Deleting…' : confirmLabel}
        </button>
      </div>
    </Dialog>
  )
}
