import { FileWarning, Megaphone } from 'lucide-react'
import { Link } from 'react-router-dom'

import ActivityItem from '../components/ActivityItem'
import CampaignCard from '../components/CampaignCard'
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
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {STAT_TILES.map(({ key, label }) => (
              <div key={key} className="rounded-lg border border-line bg-surface p-4 shadow-sm">
                <dt className="text-xs text-ink-muted">{label}</dt>
                <dd className="mt-1 text-2xl font-semibold tracking-tight text-ink">
                  {overview[key]}
                </dd>
              </div>
            ))}
          </dl>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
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
              <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {overview.recent_campaigns.map((campaign) => (
                  <CampaignCard key={campaign.id} campaign={campaign} />
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">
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
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface px-5">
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
