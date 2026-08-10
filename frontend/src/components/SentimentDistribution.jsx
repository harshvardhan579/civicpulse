import {
  SENTIMENT_LABELS,
  SENTIMENT_PRESENTATION,
  describeDistribution,
  formatPercent,
} from '../lib/survey'

/**
 * One horizontal stacked bar plus an exact legend.
 *
 * Every number rendered here comes from the server's `SentimentBreakdown`,
 * which is computed from stored rows. Nothing is derived in the browser — a
 * percentage recomputed client-side could disagree with the API over rounding
 * and there would be no way to tell which one was right.
 *
 * Three accessibility properties this deliberately has:
 * - the bar is `aria-hidden` and a full sentence carries the same information,
 *   because a segmented bar is unreadable to a screen reader either way;
 * - every segment's meaning appears as text and an icon in the legend, so the
 *   colours are redundant rather than load-bearing;
 * - a zero-count class stays in the legend showing 0 and 0.0%, instead of
 *   disappearing, so "no negative responses" is distinguishable from "negative
 *   responses were not counted".
 *
 * @param {{distribution: object, total: number, kind?: string,
 *   labelledTotal?: number, compact?: boolean}} props
 */
export default function SentimentDistribution({
  distribution,
  total,
  kind = 'Model',
  compact = false,
}) {
  if (!distribution) return null

  const labelled =
    SENTIMENT_LABELS.reduce((sum, label) => sum + (distribution[label] ?? 0), 0) || 0
  const description = describeDistribution(distribution, { total, kind })

  return (
    <div>
      <p className="sr-only">{description}</p>

      {labelled === 0 ? (
        <p className="rounded-md border border-dashed border-line-strong bg-surface-muted px-3 py-4 text-center text-sm text-ink-muted">
          No responses have been classified yet.
        </p>
      ) : (
        <div
          className="flex h-3 w-full overflow-hidden rounded-full bg-surface-muted"
          aria-hidden="true"
        >
          {SENTIMENT_LABELS.map((label) => {
            const count = distribution[label] ?? 0
            if (count === 0) return null
            // Width from the labelled total, so the bar always fills even when
            // some rows are unlabelled — the legend states the counts exactly.
            const width = (count / labelled) * 100
            return (
              <span
                key={label}
                style={{ width: `${width}%` }}
                className={`${SENTIMENT_PRESENTATION[label].barClassName} h-full`}
              />
            )
          })}
        </div>
      )}

      <ul
        className={`mt-3 grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}
      >
        {SENTIMENT_LABELS.map((label) => {
          const { label: text, icon: Icon, textClassName, barClassName } = SENTIMENT_PRESENTATION[label]
          return (
            <li
              key={label}
              className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2"
            >
              <span className={`size-2.5 shrink-0 rounded-full ${barClassName}`} aria-hidden="true" />
              <Icon size={14} className={`shrink-0 ${textClassName}`} aria-hidden="true" />
              {/* `truncate` is not decorative: without it the label overflows
                  its box and overlaps the count in the narrow side-by-side
                  comparison layout. */}
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{text}</span>
              <span className="shrink-0 text-xs whitespace-nowrap text-ink-soft">
                <span className="font-semibold text-ink">{distribution[label] ?? 0}</span>
                <span className="text-ink-muted"> · {formatPercent(distribution[`${label}_pct`])}</span>
              </span>
            </li>
          )
        })}
      </ul>

      {distribution.unlabelled > 0 ? (
        <p className="mt-2 text-xs text-ink-muted">
          {distribution.unlabelled} response{distribution.unlabelled === 1 ? '' : 's'} not
          analysed. Percentages use the {labelled} classified response
          {labelled === 1 ? '' : 's'} as the denominator.
        </p>
      ) : null}
    </div>
  )
}
