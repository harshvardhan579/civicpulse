import { FileWarning, Megaphone } from 'lucide-react'
import { Link } from 'react-router-dom'

import ActivityItem from '../components/ActivityItem'
import CampaignRegisterItem from '../components/CampaignRegisterItem'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import { api } from '../lib/api'
import { useApiResource } from '../lib/useApiResource'

/** `OverviewResponse` field → stat tile label. Every number is computed server-side. */
const STAT_TILES = [
  { key: 'total_campaigns', label: 'Total campaigns' },
  { key: 'draft_campaigns', label: 'Draft' },
  { key: 'ready_campaigns', label: 'Ready' },
  { key: 'archived_campaigns', label: 'Archived' },
  { key: 'total_audience_segments', label: 'Audience segments' },
]

export default function Overview() {
  const { data: overview, status, error, refresh } = useApiResource('overview', (signal) =>
    api.getOverview({ signal }),
  )

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">Overview</h1>
        <p className="mt-1 text-sm text-ink-soft">
          A snapshot of the synthetic campaign workspace, computed from the current database state.
        </p>
      </div>

      {status === 'loading' ? <LoadingState label="Loading overview…" /> : null}
      {status === 'error' ? <ErrorState message={error} onRetry={refresh} /> : null}

      {status === 'ready' ? (
        <>
          {/*
            One composed band, separated by rules rather than five elevated
            cards. The figures are counts of what is stored, so they belong
            together as a single reading; boxing each one implied five
            independent metrics worth comparing.

            Two columns at the narrowest widths, three from `sm`, five from
            `lg`. Five never divides into a two- or three-column grid evenly,
            so the last figure would sit alone on its own row — the band uses
            a left rule per cell instead of a box, which makes an odd trailing
            cell read as part of the group rather than as an orphan.
          */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-line py-5 sm:grid-cols-3 lg:grid-cols-5">
            {STAT_TILES.map(({ key, label }) => (
              <div key={key} className="border-l-2 border-line pl-3">
                <dt className="text-xs leading-tight text-ink-muted">{label}</dt>
                <dd className="tabular mt-1.5 text-[26px] leading-none font-semibold tracking-tight text-ink">
                  {overview[key]}
                </dd>
              </div>
            ))}
          </dl>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[13px] font-semibold tracking-[0.08em] text-ink-soft uppercase">
                Recent campaigns
              </h2>
              <Link to="/campaigns" className="text-sm font-medium text-accent hover:underline">
                View all
              </Link>
            </div>

            {overview.recent_campaigns.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  icon={Megaphone}
                  title="No campaigns yet"
                  description="Create a fictional campaign brief to get started."
                  action={
                    <Link
                      to="/campaigns/new"
                      className="inline-flex rounded-md focus-on-fill bg-accent px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                    >
                      New campaign
                    </Link>
                  }
                />
              </div>
            ) : (
              <ul className="mt-2 border-t border-line">
                {overview.recent_campaigns.map((campaign) => (
                  <CampaignRegisterItem key={campaign.id} campaign={campaign} />
                ))}
              </ul>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[13px] font-semibold tracking-[0.08em] text-ink-soft uppercase">
                Recent activity
              </h2>
              <Link to="/activity" className="text-sm font-medium text-accent hover:underline">
                View all
              </Link>
            </div>

            {overview.recent_activity.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  icon={FileWarning}
                  title="No activity yet"
                  description="Activity appears here as campaigns and audience segments are created and changed."
                />
              </div>
            ) : (
              <ul className="mt-2 divide-y divide-line border-t border-line">
                {overview.recent_activity.map((event) => (
                  <ActivityItem key={event.id} event={event} />
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
