import { Pencil, Trash2 } from 'lucide-react'

import SyntheticBadge from './SyntheticBadge'

function SegmentTagList({ label, items }) {
  if (!items?.length) return null
  return (
    <div className="mt-3">
      <h4 className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">{label}</h4>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li
            key={item}
            className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-xs text-ink-soft"
          >
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Full card for one synthetic audience segment on the campaign detail page.
 *
 * @param {{segment: object, onEdit: () => void, onDelete: () => void}} props
 *   segment is an `AudienceSegmentResponse` from the API.
 */
export default function SegmentCard({ segment, onEdit, onDelete, readOnly = false }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words text-sm font-semibold tracking-tight text-ink">
          {segment.name}
        </h3>
        <div className="flex shrink-0 items-center gap-1.5">
          <SyntheticBadge />
          {/* Omitted rather than disabled: an icon-only button with no label
              cannot carry its own explanation, and the screen states the
              read-only reason once, above. */}
          {readOnly ? null : (
            <>
              <button
                type="button"
                onClick={onEdit}
                aria-label={`Edit ${segment.name}`}
                className="rounded-md border border-line bg-surface p-1.5 text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                <Pencil size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onDelete}
                aria-label={`Remove ${segment.name}`}
                className="rounded-md border border-line bg-surface p-1.5 text-ink-muted transition-colors hover:border-caution/40 hover:text-caution"
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      <p className="mt-2.5 text-sm leading-relaxed break-words text-ink-soft">
        {segment.perspective}
      </p>

      <SegmentTagList label="Priorities" items={segment.priorities} />
      <SegmentTagList label="Concerns" items={segment.concerns} />
      <SegmentTagList label="Information needs" items={segment.information_needs} />
    </div>
  )
}
