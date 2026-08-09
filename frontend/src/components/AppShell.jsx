import { Outlet } from 'react-router-dom'

import { useBackendHealth } from '../lib/useBackendHealth'
import ConnectionStatus from './ConnectionStatus'
import Sidebar from './Sidebar'

/**
 * Application shell: persistent navigation, a header carrying the live
 * backend indicator, and the routed page body. Backend health is owned here
 * and handed to pages through the router outlet context.
 *
 * The header is deliberately route-agnostic — each page renders its own
 * heading in the body instead of the shell trying to derive one from the
 * pathname. A campaign's detail and edit routes carry a dynamic id segment,
 * so a static path-to-title map can't describe them; letting each page own
 * its heading works the same for every route without special-casing.
 */
export default function AppShell() {
  const health = useBackendHealth()

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4 sm:px-8">
          <p className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
            Synthetic demo workspace
          </p>
          <ConnectionStatus status={health.status} onRetry={health.refresh} />
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-8 sm:px-8">
          <Outlet context={health} />
        </main>

        {/*
          Describes what the workspace actually holds today. Messages and
          survey responses belong to later phases; naming them here would
          claim data this build does not have.
        */}
        <footer className="border-t border-line px-5 py-4 text-xs text-ink-muted sm:px-8">
          All campaign briefs and audience segments are fictional and synthetic. CivicPulse
          contains no real voter data.
        </footer>
      </div>
    </div>
  )
}
