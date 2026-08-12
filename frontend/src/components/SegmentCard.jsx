import { Pencil, Trash2 } from 'lucide-react'

/**
 * One audience definition in the campaign's register.
 *
 * Renders an `<li>`; the parent owns the list. The name stays an `<h3>`
 * because it is how the segment is identified both on screen and in the
 * Playwright workflow, which locates a segment by heading name.
 *
 * The synthetic badge is gone from each row. Every segment in this product is
 * synthetic, the campaign header says so once, and repeating it on every entry
 * turned a register into a wall of identical pills.
 *
 * @param {{segment: object, onEdit: () => void, onDelete: () => void,
 *   readOnly?: boolean}} props segment is an `AudienceSegmentResponse`.
 */
function FieldList({ label, items }) {
  if (!items?.length) return null
  return (
    <div className="min-w-0">
      <h4 className="text-[11px] font-medium tracking-[0.08em] text-ink-muted uppercase">
        {label}
      </h4>
      {/*
        Plain text, not pills. A priority is a sentence a researcher wrote, not
        a lifecycle state — rendering it as a badge both misrepresents it and
        forces long entries to wrap inside a rounded box.
      */}
      <ul className="mt-1.5 space-y-1">
        {items.map((item) => (
          <li key={item} className="text-sm leading-snug break-words text-ink-soft">
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function SegmentCard({ segment, onEdit, onDelete, readOnly = false }) {
  return (
    <li className="border-b border-line py-5 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <h3 className="min-w-0 flex-1 text-[15px] leading-snug font-semibold break-words text-ink">
          {segment.name}
        </h3>

        {/* Omitted rather than disabled: an icon-only button with no label
            cannot carry its own explanation, and the screen states the
            read-only reason once, above. */}
        {readOnly ? null : (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onEdit}
              aria-label={`Edit ${segment.name}`}
              className="grid size-11 place-items-center rounded-sm text-ink-muted transition-colors duration-(--motion-control) hover:bg-surface-muted hover:text-ink"
            >
              <Pencil size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label={`Remove ${segment.name}`}
              className="grid size-11 place-items-center rounded-sm text-ink-muted transition-colors duration-(--motion-control) hover:bg-caution-soft hover:text-caution"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <p className="mt-1.5 max-w-(--measure-prose) text-sm leading-relaxed break-words text-ink-soft">
        {segment.perspective}
      </p>

      {/*
        Three aligned regions at wide widths; at 1024px and below they wrap
        beneath the identity rather than compressing into unreadable columns.
      */}
      <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        <FieldList label="Priorities" items={segment.priorities} />
        <FieldList label="Concerns" items={segment.concerns} />
        <FieldList label="Information needs" items={segment.information_needs} />
      </div>
    </li>
  )
}
