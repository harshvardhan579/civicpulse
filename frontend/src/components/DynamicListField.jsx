import { useId, useRef } from 'react'
import { Plus, Trash2 } from 'lucide-react'

let rowIdCounter = 0
function nextRowId() {
  rowIdCounter += 1
  return `row-${rowIdCounter}`
}

/**
 * Repeatable, add/remove list of short text entries (key facts, guardrails,
 * priorities, concerns, information needs).
 *
 * Rows are `{id, value}` objects with a stable client-side id generated once
 * per row at add-time — never the array index — so React keys stay correct
 * even after a row in the middle is removed.
 *
 * `entryLabelPrefix` only affects the accessible names of the per-row
 * controls, which are otherwise derived from `label`. When several of these
 * lists appear on one page — five draft audience segments each with
 * priorities, concerns, and information needs — deriving from `label` alone
 * would give fifteen "Add priorities"/"Priorities entry 1" controls the same
 * accessible name. Passing a per-segment prefix keeps each one distinct
 * without changing the visible legend or button text.
 *
 * @param {{
 *   label: string,
 *   description?: string,
 *   rows: {id: string, value: string}[],
 *   onChange: (rows: {id: string, value: string}[]) => void,
 *   maxItems: number,
 *   itemMaxLength?: number,
 *   placeholder?: string,
 *   entryLabelPrefix?: string,
 * }} props
 */
export default function DynamicListField({
  label,
  description,
  rows,
  onChange,
  maxItems,
  itemMaxLength = 400,
  placeholder,
  entryLabelPrefix,
}) {
  const fieldsetId = useId()
  const lastAddedInputRef = useRef(null)
  const entryName = entryLabelPrefix ?? label

  function updateRow(id, value) {
    onChange(rows.map((row) => (row.id === id ? { ...row, value } : row)))
  }

  function addRow() {
    if (rows.length >= maxItems) return
    onChange([...rows, { id: nextRowId(), value: '' }])
    requestAnimationFrame(() => lastAddedInputRef.current?.focus())
  }

  function removeRow(id) {
    onChange(rows.filter((row) => row.id !== id))
  }

  return (
    <fieldset>
      <legend className="text-sm font-medium text-ink">{label}</legend>
      {description ? <p className="mt-1 text-xs text-ink-muted">{description}</p> : null}

      <div className="mt-2.5 space-y-2">
        {rows.map((row, index) => (
          <div key={row.id} className="flex items-start gap-2">
            <label htmlFor={`${fieldsetId}-${row.id}`} className="sr-only">
              {entryName} entry {index + 1}
            </label>
            <input
              id={`${fieldsetId}-${row.id}`}
              ref={index === rows.length - 1 ? lastAddedInputRef : undefined}
              type="text"
              value={row.value}
              maxLength={itemMaxLength}
              placeholder={placeholder}
              onChange={(event) => updateRow(row.id, event.target.value)}
              className="w-full min-w-0 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
            />
            <button
              type="button"
              onClick={() => removeRow(row.id)}
              aria-label={`Remove ${entryName.toLowerCase()} entry ${index + 1}`}
              className="shrink-0 rounded-md border border-line bg-surface p-2 text-ink-muted transition-colors hover:border-caution/40 hover:text-caution"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={addRow}
        disabled={rows.length >= maxItems}
        aria-label={`Add ${entryName.toLowerCase()} (${rows.length}/${maxItems})`}
        className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-dashed border-line-strong px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line-strong disabled:hover:text-ink-soft"
      >
        <Plus size={13} aria-hidden="true" />
        Add {label.toLowerCase()}
        <span className="text-ink-muted">
          ({rows.length}/{maxItems})
        </span>
      </button>
    </fieldset>
  )
}
