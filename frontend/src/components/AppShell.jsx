import { Outlet, useLocation } from 'react-router-dom'

import { useBackendHealth } from '../lib/useBackendHealth'
import ConnectionStatus from './ConnectionStatus'
import Sidebar from './Sidebar'

/** Header title per route. Extended as later phases add routes. */
const PAGE_TITLES = { '/': 'Overview' }

/**
 * Application shell: persistent navigation, a header carrying the live backend
 * indicator, and the routed page body. Backend health is owned here and handed
 * to pages through the router outlet context.
 */
export default function AppShell() {
  const health = useBackendHealth()
  const { pathname } = useLocation()
  const title = PAGE_TITLES[pathname] ?? 'Not found'

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4 sm:px-8">
          <div className="min-w-0">
            <p className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
              Workspace
            </p>
            <h1 className="truncate text-lg font-semibold tracking-tight text-ink">
              {title}
            </h1>
          </div>
          <ConnectionStatus status={health.status} onRetry={health.refresh} />
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-8 sm:px-8">
          <Outlet context={health} />
        </main>

        <footer className="border-t border-line px-5 py-4 text-xs text-ink-muted sm:px-8">
          All campaign briefs, messages, and survey responses in CivicPulse are
          fictional and synthetic. No real voter data is used.
        </footer>
      </div>
    </div>
  )
}
