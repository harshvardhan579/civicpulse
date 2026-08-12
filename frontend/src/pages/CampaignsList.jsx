import { useEffect, useState } from 'react'
import { Megaphone, Plus, Search } from 'lucide-react'
import { Link } from 'react-router-dom'

import CampaignRegisterItem from '../components/CampaignRegisterItem'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import Pagination from '../components/Pagination'
import { api } from '../lib/api'
import { useApiResource } from '../lib/useApiResource'

const PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 300

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'ready', label: 'Ready' },
  { value: 'archived', label: 'Archived' },
]

export default function CampaignsList() {
  const [qInput, setQInput] = useState('')
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [offset, setOffset] = useState(0)

  // Debounce free-text search so every keystroke doesn't fire a request.
  useEffect(() => {
    const timer = setTimeout(() => setQ(qInput.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [qInput])

  // A changed search or filter always returns to the first page. Applied
  // during render (guarded by comparing against the previous filters)
  // rather than in an effect, per React's guidance on adjusting state when
  // a value changes: https://react.dev/learn/you-might-not-need-an-effect
  const [lastFilters, setLastFilters] = useState([q, statusFilter])
  if (lastFilters[0] !== q || lastFilters[1] !== statusFilter) {
    setLastFilters([q, statusFilter])
    setOffset(0)
  }

  const { data, status, error, refresh } = useApiResource(
    `campaigns:${q}:${statusFilter}:${offset}`,
    (signal) =>
      api.listCampaigns({
        q: q || undefined,
        status: statusFilter || undefined,
        limit: PAGE_SIZE,
        offset,
        signal,
      }),
  )

  const hasFilters = q !== '' || statusFilter !== ''

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-normal tracking-tight text-ink">Campaigns</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Fictional, nonpartisan campaign briefs and their synthetic audience segments.
          </p>
        </div>
        <Link
          to="/campaigns/new"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
        >
          <Plus size={15} aria-hidden="true" />
          New campaign
        </Link>
      </div>

      {/*
        Search takes a full row of its own below `sm`. Sharing the row with the
        status select left it around 190px wide at 360px, which clipped the
        placeholder mid-word — and the placeholder is the only on-screen
        statement of what the field searches, so clipping it removes the
        field's purpose rather than just some text. The visually-hidden labels
        stay regardless: a placeholder is not an accessible name.
      */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="relative min-w-0">
          <Search
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <label htmlFor="campaign-search" className="sr-only">
            Search campaigns
          </label>
          <input
            id="campaign-search"
            type="search"
            value={qInput}
            onChange={(event) => setQInput(event.target.value)}
            placeholder="Search title, issue area, or jurisdiction…"
            className="min-h-11 w-full rounded-sm border border-control-line bg-elevated py-2 pr-3 pl-9 text-sm text-ink transition-colors duration-(--motion-control) placeholder:text-ink-muted hover:border-ink-muted focus:border-accent"
          />
        </div>

        <label htmlFor="campaign-status-filter" className="sr-only">
          Filter by status
        </label>
        <select
          id="campaign-status-filter"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          className="min-h-11 rounded-sm border border-control-line bg-elevated px-3 py-2 text-sm text-ink transition-colors duration-(--motion-control) hover:border-ink-muted focus:border-accent sm:min-w-[9.5rem]"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {status === 'loading' ? <LoadingState label="Loading campaigns…" /> : null}
      {status === 'error' ? <ErrorState message={error} onRetry={refresh} /> : null}

      {status === 'ready' && data.items.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title={hasFilters ? 'No campaigns match' : 'No campaigns yet'}
          description={
            hasFilters
              ? 'Try a different search term or status filter.'
              : 'Create a fictional campaign brief to get started.'
          }
          action={
            hasFilters ? undefined : (
              <Link
                to="/campaigns/new"
                className="inline-flex rounded-md focus-on-fill bg-accent px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
              >
                New campaign
              </Link>
            )
          }
        />
      ) : null}

      {status === 'ready' && data.items.length > 0 ? (
        <>
          {/*
            A register, not a gallery. One `<ul>` adapts from stacked summaries
            to aligned rows, so a single campaign reads as the first entry in a
            list rather than as one card marooned in a three-column grid.
          */}
          <ul className="border-t border-line">
            {data.items.map((campaign) => (
              <CampaignRegisterItem key={campaign.id} campaign={campaign} />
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
