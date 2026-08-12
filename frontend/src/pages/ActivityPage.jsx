import { useState } from 'react'
import { FileWarning } from 'lucide-react'

import ActivityItem from '../components/ActivityItem'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import Pagination from '../components/Pagination'
import { api } from '../lib/api'
import { useApiResource } from '../lib/useApiResource'

const PAGE_SIZE = 20

const EVENT_TYPE_OPTIONS = [
  { value: '', label: 'All activity' },
  { value: 'campaign.created', label: 'Campaign created' },
  { value: 'campaign.updated', label: 'Campaign updated' },
  { value: 'campaign.status_changed', label: 'Campaign status changed' },
  { value: 'campaign.deleted', label: 'Campaign deleted' },
  { value: 'audience_segment.created', label: 'Segment added' },
  { value: 'audience_segment.updated', label: 'Segment updated' },
  { value: 'audience_segment.deleted', label: 'Segment removed' },
]

export default function ActivityPage() {
  const [eventType, setEventType] = useState('')
  const [offset, setOffset] = useState(0)

  // A changed filter always returns to the first page. Applied during
  // render (guarded by comparing against the previous filter) rather than
  // in an effect, per React's guidance on adjusting state when a value
  // changes: https://react.dev/learn/you-might-not-need-an-effect
  const [lastEventType, setLastEventType] = useState(eventType)
  if (lastEventType !== eventType) {
    setLastEventType(eventType)
    setOffset(0)
  }

  const { data, status, error, refresh } = useApiResource(
    `activity:${eventType}:${offset}`,
    (signal) =>
      api.listActivity({ eventType: eventType || undefined, limit: PAGE_SIZE, offset, signal }),
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">Activity</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Every campaign and audience-segment change in this workspace, newest first.
          </p>
        </div>

        <div>
          <label htmlFor="activity-event-type" className="sr-only">
            Filter by event type
          </label>
          <select
            id="activity-event-type"
            value={eventType}
            onChange={(event) => setEventType(event.target.value)}
            className="rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
          >
            {EVENT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {status === 'loading' ? <LoadingState label="Loading activity…" /> : null}
      {status === 'error' ? <ErrorState message={error} onRetry={refresh} /> : null}

      {status === 'ready' && data.items.length === 0 ? (
        <EmptyState
          icon={FileWarning}
          title="No activity yet"
          description="Activity appears here as campaigns and audience segments are created and changed."
        />
      ) : null}

      {status === 'ready' && data.items.length > 0 ? (
        <>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-5">
            {data.items.map((event) => (
              <ActivityItem key={event.id} event={event} />
            ))}
          </ul>
          <Pagination
            total={data.total}
            limit={data.limit}
            offset={data.offset}
            onOffsetChange={setOffset}
          />
        </>
      ) : null}
    </div>
  )
}
