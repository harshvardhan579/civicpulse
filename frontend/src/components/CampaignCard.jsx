import { ChevronRight, MapPin, Users } from 'lucide-react'
import { Link } from 'react-router-dom'

import { formatDateTime, formatRelativeTime } from '../lib/format'
import StatusBadge from './StatusBadge'
import SyntheticBadge from './SyntheticBadge'

/**
 * Summary card for a campaign in the CampaignsList grid.
 *
 * @param {{campaign: object}} props campaign is a `CampaignSummary` from the API.
 */
export default function CampaignCard({ campaign }) {
  return (
    <Link
      to={`/campaigns/${campaign.id}`}
      className="group flex flex-col rounded-lg border border-line bg-surface p-5 shadow-sm transition-colors hover:border-accent/40 hover:shadow"
    >
      <div className="flex items-start justify-between gap-3">
        <StatusBadge status={campaign.status} />
        {campaign.is_synthetic ? <SyntheticBadge /> : null}
      </div>

      <h3 className="mt-3 text-base font-semibold tracking-tight text-ink group-hover:text-accent">
        {campaign.title}
      </h3>
      <p className="mt-1 text-sm text-ink-soft">{campaign.issue_area}</p>

      <div className="mt-3 flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
        <MapPin size={13} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{campaign.jurisdiction}</span>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <Users size={13} aria-hidden="true" />
          {campaign.segment_count} {campaign.segment_count === 1 ? 'segment' : 'segments'}
        </span>
        <span
          className="inline-flex items-center gap-1"
          title={`Updated ${formatDateTime(campaign.updated_at)}`}
        >
          Updated {formatRelativeTime(campaign.updated_at)}
          <ChevronRight
            size={13}
            className="transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </span>
      </div>
    </Link>
  )
}
