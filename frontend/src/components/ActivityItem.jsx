import { Pencil, PlusCircle, RefreshCcw, Trash2, UserCog, UserMinus, UserPlus } from 'lucide-react'
import { Link } from 'react-router-dom'

import { formatDateTime, formatRelativeTime } from '../lib/format'

const PRESENTATION = {
  'campaign.created': { icon: PlusCircle, tone: 'bg-positive-soft text-positive' },
  'campaign.updated': { icon: Pencil, tone: 'bg-surface-muted text-ink-soft' },
  'campaign.status_changed': { icon: RefreshCcw, tone: 'bg-accent-soft text-accent' },
  'campaign.deleted': { icon: Trash2, tone: 'bg-caution-soft text-caution' },
  'audience_segment.created': { icon: UserPlus, tone: 'bg-positive-soft text-positive' },
  'audience_segment.updated': { icon: UserCog, tone: 'bg-surface-muted text-ink-soft' },
  'audience_segment.deleted': { icon: UserMinus, tone: 'bg-caution-soft text-caution' },
}

const FALLBACK_PRESENTATION = { icon: Pencil, tone: 'bg-surface-muted text-ink-soft' }

/**
 * One row in an activity feed (Overview's recent activity or the full
 * Activity page).
 *
 * @param {{event: object}} props event is an `ActivityEventResponse` from the API.
 */
export default function ActivityItem({ event }) {
  const { icon: Icon, tone } = PRESENTATION[event.event_type] ?? FALLBACK_PRESENTATION

  return (
    <li className="flex gap-3 py-3">
      <span
        className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${tone}`}
        aria-hidden="true"
      >
        <Icon size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{event.title}</p>
        <p className="mt-0.5 text-sm break-words text-ink-soft">{event.description}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
          <time dateTime={event.created_at} title={formatDateTime(event.created_at)}>
            {formatRelativeTime(event.created_at)}
          </time>
          {event.campaign_id ? (
            <Link
              to={`/campaigns/${event.campaign_id}`}
              className="font-medium text-accent hover:underline"
            >
              View campaign
            </Link>
          ) : null}
        </div>
      </div>
    </li>
  )
}
