import { NavLink } from 'react-router-dom'

import { NAV_ITEMS } from '../lib/navigation'
import ConnectionStatus from './ConnectionStatus'
import MobileNav from './MobileNav'
import Wordmark from './Wordmark'

/**
 * Desktop navigation rail: the wordmark, the persistent nav, and the backend
 * indicator parked at the bottom. On small screens the vertical list is
 * hidden in favour of `MobileNav`'s drawer, so every destination stays
 * reachable instead of being clipped by a horizontally-scrolling strip.
 *
 * The active item is marked with a rule and a tonal wash rather than a filled
 * pill. A pill reads as a button — something you press to make it happen —
 * which is the wrong signal for "you are already here", and at the previous
 * width the lavender block was the loudest thing on every screen.
 *
 * Health lives here rather than in a page header because it is telemetry: a
 * visitor needs it only when something is wrong, and then it is the first
 * thing they look for. It stays a `role="status"` live region either way.
 *
 * @param {{health?: {status: string, refresh?: () => void}}} props
 */
export default function Sidebar({ health }) {
  return (
    <aside className="border-b border-line bg-surface lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[248px] lg:shrink-0 lg:flex-col lg:border-r lg:border-b-0">
      <div className="flex items-center gap-3 px-5 py-3.5 lg:border-b lg:border-line">
        <Wordmark />
        <MobileNav health={health} />
      </div>

      <nav aria-label="Primary" className="hidden px-3 py-4 lg:block lg:flex-1">
        <ul className="flex flex-col gap-0.5">
          {NAV_ITEMS.map(({ label, icon: Icon, to, end }) => (
            <li key={label}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 border-l-2 py-2 pr-3 pl-3 text-sm transition-colors duration-(--motion-control) ${
                    isActive
                      ? 'border-accent bg-accent-soft/60 font-medium text-accent'
                      : 'border-transparent text-ink-soft hover:bg-surface-muted hover:text-ink'
                  }`
                }
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {/* Desktop only: the drawer carries its own copy for small screens. */}
      {health ? (
        <div className="hidden border-t border-line px-4 py-3 lg:block">
          <ConnectionStatus status={health.status} onRetry={health.refresh} />
        </div>
      ) : null}
    </aside>
  )
}
