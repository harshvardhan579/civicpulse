import { Link } from 'react-router-dom'

import { formatDateHeading, formatTimeOfDay, localDayKey } from '../lib/format'

/**
 * The Activity page's dated register.
 *
 * Separate from `ActivityItem`, which stays the compact preview row on the
 * Overview. The two are genuinely different presentations of the same event —
 * a scannable ledger with a time gutter and calendar-date groups here, a short
 * summary line there — rather than one component being used twice.
 *
 * **Ordering is the API's, never re-derived.** The backend orders by
 * `created_at DESC, id DESC`, which is both newest-first and deterministic for
 * events sharing a timestamp. Grouping walks the array in the order it arrived
 * and starts a new group when the calendar day changes, so no sort happens
 * here and the response array is never mutated in place.
 *
 * @param {{events: object[]}} props events are `ActivityEventResponse` objects.
 */
function groupByDay(events) {
  const groups = []
  for (const event of events) {
    const key = localDayKey(event.created_at)
    const current = groups[groups.length - 1]
    if (current && current.key === key) current.events.push(event)
    else groups.push({ key, heading: formatDateHeading(event.created_at), events: [event] })
  }
  return groups
}

export default function ActivityLedger({ events }) {
  const groups = groupByDay(events)

  return (
    <div className="border-t border-line">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`activity-day-${group.key}`}>
          <h2
            id={`activity-day-${group.key}`}
            className="tabular sticky top-0 z-10 border-b border-line bg-canvas py-2 font-serif text-sm font-normal text-ink-soft"
          >
            {group.heading}
          </h2>

          {/*
            An ordered list, because the order carries meaning: these are
            events in the sequence they happened. `<ul>` would tell assistive
            technology the opposite.
          */}
          <ol className="mb-6">
            {group.events.map((event) => (
              <li
                key={event.id}
                className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-b border-line py-3 last:border-b-0"
              >
                {/*
                  A fixed, narrow gutter. The time is the scanning anchor, so
                  it stays first in the DOM and aligned down the column — but
                  it is metadata, so it never grows to compete with the event.
                */}
                <time
                  dateTime={event.created_at}
                  className="tabular w-[4.5rem] pt-px text-xs text-ink-muted"
                >
                  {formatTimeOfDay(event.created_at)}
                </time>

                <div className="min-w-0">
                  <p className="text-sm font-medium break-words text-ink">{event.title}</p>
                  <p className="mt-0.5 max-w-(--measure-prose) text-sm break-words text-ink-soft">
                    {event.description}
                  </p>

                  {/*
                    Only when the relationship still exists. `campaign_id` is
                    nullable and becomes null on ON DELETE SET NULL, so a
                    deleted campaign simply has no link — the persisted title
                    and description already say what happened. Nothing is
                    labelled "deleted" here: a null campaign_id does not prove
                    deletion, and inventing that claim would be a fabrication.
                  */}
                  {event.campaign_id ? (
                    <Link
                      to={`/campaigns/${event.campaign_id}`}
                      className="mt-1.5 inline-block text-xs font-medium text-accent underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:decoration-accent"
                    >
                      View campaign
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}
