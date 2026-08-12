/** Shared formatting helpers, so timestamps read consistently across the app. */

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

const DIVISIONS = [
  { amount: 60, unit: 'second' },
  { amount: 60, unit: 'minute' },
  { amount: 24, unit: 'hour' },
  { amount: 7, unit: 'day' },
  { amount: 4.34524, unit: 'week' },
  { amount: 12, unit: 'month' },
  { amount: Number.POSITIVE_INFINITY, unit: 'year' },
]

/** Format an ISO timestamp as an absolute, locale-aware date and time. */
export function formatDateTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return dateTimeFormatter.format(date)
}

const timeOfDayFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
})

const dateHeadingFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
})

/** Format an ISO timestamp as a time of day, e.g. "09:37". */
export function formatTimeOfDay(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return timeOfDayFormatter.format(date)
}

/** Format an ISO timestamp as a full calendar date, e.g. "August 12, 2026". */
export function formatDateHeading(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return dateHeadingFormatter.format(date)
}

/**
 * A stable key for the local calendar day an instant falls on.
 *
 * Derived from the same local-time getters the heading and the row time use,
 * so an event at 23:50 can never be filed under one date while displaying a
 * time that belongs to another. Using the ISO string's date part instead would
 * group by UTC while the visible time is local — the exact midnight bug.
 */
export function localDayKey(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

/** Format an ISO timestamp relative to now, e.g. "3 hours ago". */
export function formatRelativeTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''

  let duration = (date.getTime() - Date.now()) / 1000
  for (const division of DIVISIONS) {
    if (Math.abs(duration) < division.amount) {
      return relativeFormatter.format(Math.round(duration), division.unit)
    }
    duration /= division.amount
  }
  return formatDateTime(iso)
}
