import { Activity } from 'lucide-react'
import { NavLink } from 'react-router-dom'

import { NAV_ITEMS } from '../lib/navigation'
import MobileNav from './MobileNav'

const ITEM_BASE = 'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors'

/**
 * Desktop sidebar: brand row plus the full persistent nav. On small screens
 * the vertical nav list is hidden in favor of `MobileNav`'s drawer, so every
 * item — active or planned — stays reachable instead of being clipped by a
 * horizontally-scrolling strip that only showed the first few labels.
 *
 * The subtitle is allowed to wrap instead of truncating: at the previous
 * `w-64` width "Message & Survey Intelligence" clipped with an ellipsis even
 * on desktop, where there was no space pressure to justify it.
 */
export default function Sidebar() {
  return (
    <aside className="border-b border-line bg-surface lg:sticky lg:top-0 lg:h-screen lg:w-72 lg:shrink-0 lg:border-r lg:border-b-0">
      <div className="flex items-center gap-3 px-5 py-4 lg:border-b lg:border-line">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-white"
          aria-hidden="true"
        >
          <Activity size={18} strokeWidth={2.25} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold tracking-tight text-ink">
            CivicPulse
          </span>
          <span className="block text-xs leading-snug text-ink-muted">
            Message &amp; Survey Intelligence
          </span>
        </span>
        <MobileNav />
      </div>

      <nav aria-label="Primary" className="hidden px-3 pb-3 lg:block lg:py-4">
        <ul className="flex flex-col gap-1">
          {NAV_ITEMS.map(({ label, icon: Icon, to, end }) => (
            <li key={label}>
              {to ? (
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `${ITEM_BASE} ${
                      isActive
                        ? 'bg-accent-soft font-medium text-accent'
                        : 'text-ink-soft hover:bg-surface-muted hover:text-ink'
                    }`
                  }
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{label}</span>
                </NavLink>
              ) : (
                <span
                  className={`${ITEM_BASE} cursor-default text-ink-muted`}
                  aria-disabled="true"
                  title="Planned for a later phase"
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{label}</span>
                  <span className="ml-auto rounded border border-line px-1.5 py-px text-[10px] tracking-wide text-ink-muted uppercase">
                    Later
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  )
}
