import {
  Activity,
  ChartLine,
  ClipboardList,
  History,
  LayoutDashboard,
  MessageSquareText,
} from 'lucide-react'
import { NavLink } from 'react-router-dom'

/**
 * Navigation foundation. Only Overview is routable in Phase 0; the remaining
 * sections are shown as planned so the shell reads honestly rather than
 * pretending to be a finished product.
 */
const NAV_ITEMS = [
  { label: 'Overview', icon: LayoutDashboard, to: '/' },
  { label: 'Messages', icon: MessageSquareText },
  { label: 'Survey Data', icon: ClipboardList },
  { label: 'Insights', icon: ChartLine },
  { label: 'Activity', icon: History },
]

const ITEM_BASE =
  'flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors lg:w-full'

export default function Sidebar() {
  return (
    <aside className="border-b border-line bg-surface lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:shrink-0 lg:border-r lg:border-b-0">
      <div className="flex items-center gap-3 px-5 py-4 lg:border-b lg:border-line">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-white"
          aria-hidden="true"
        >
          <Activity size={18} strokeWidth={2.25} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold tracking-tight text-ink">
            CivicPulse
          </span>
          <span className="block truncate text-xs text-ink-muted">
            Message &amp; Survey Intelligence
          </span>
        </span>
      </div>

      <nav aria-label="Primary" className="px-3 pb-3 lg:py-4">
        <ul className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-x-visible">
          {NAV_ITEMS.map(({ label, icon: Icon, to }) => (
            <li key={label} className="lg:w-full">
              {to ? (
                <NavLink
                  to={to}
                  end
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
                  <span className="ml-auto hidden rounded border border-line px-1.5 py-px text-[10px] tracking-wide text-ink-muted uppercase lg:inline">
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
