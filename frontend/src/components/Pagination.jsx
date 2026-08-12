import { ChevronLeft, ChevronRight } from 'lucide-react'

/**
 * Prev/next pagination. Buttons disable themselves at the bounds so an
 * invalid page can never be requested.
 *
 * @param {{total: number, limit: number, offset: number, onOffsetChange: (offset: number) => void}} props
 */
export default function Pagination({ total, limit, offset, onOffsetChange }) {
  if (total === 0) return null

  const currentPage = Math.floor(offset / limit) + 1
  const totalPages = Math.max(1, Math.ceil(total / limit))
  const rangeStart = offset + 1
  const rangeEnd = Math.min(offset + limit, total)

  const canGoPrevious = offset > 0
  const canGoNext = offset + limit < total

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4"
    >
      <p className="tabular text-xs text-ink-muted">
        Showing <span className="font-medium text-ink-soft">{rangeStart}–{rangeEnd}</span> of{' '}
        <span className="font-medium text-ink-soft">{total}</span>
        {totalPages > 1 ? ` · Page ${currentPage} of ${totalPages}` : null}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!canGoPrevious}
          onClick={() => onOffsetChange(Math.max(0, offset - limit))}
          className="inline-flex min-h-9 items-center gap-1 rounded-sm border border-control-line bg-elevated px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-control-line disabled:hover:text-ink-soft"
        >
          <ChevronLeft size={14} aria-hidden="true" />
          Previous
        </button>
        <button
          type="button"
          disabled={!canGoNext}
          onClick={() => onOffsetChange(offset + limit)}
          className="inline-flex min-h-9 items-center gap-1 rounded-sm border border-control-line bg-elevated px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-control-line disabled:hover:text-ink-soft"
        >
          Next
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
    </nav>
  )
}
