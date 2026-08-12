import { useState } from 'react'
import { Menu } from 'lucide-react'
import { NavLink } from 'react-router-dom'

import { NAV_ITEMS } from '../lib/navigation'
import ConnectionStatus from './ConnectionStatus'
import Dialog from './Dialog'

const ITEM_BASE =
  'flex items-center gap-3 rounded-sm px-3 py-2.5 text-sm font-medium transition-colors duration-(--motion-control)'

/**
 * Mobile navigation trigger + drawer, built on the shared `Dialog` so it gets
 * the same focus trap, Escape-to-close, portal behaviour, and focus
 * restoration as every other overlay in the app. Every item from `NAV_ITEMS`
 * is listed, so nothing is hidden or requires horizontal scrolling to find.
 *
 * The backend indicator lives at the foot of the drawer on small screens.
 * It used to sit in a header band above every page, which cost roughly a
 * fifth of a 360px-tall viewport to tell a visitor something they only need
 * when it is broken — and it is still one tap away, still a live region.
 *
 * @param {{health?: {status: string, refresh?: () => void}}} props
 */
export default function MobileNav({ health }) {
  const [open, setOpen] = useState(false)

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation menu"
        className="grid size-11 shrink-0 place-items-center rounded-sm border border-control-line bg-elevated text-ink-soft transition-colors duration-(--motion-control) hover:border-ink-muted hover:text-ink"
      >
        <Menu size={18} aria-hidden="true" />
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} title="Menu" widthClassName="max-w-xs">
        <nav aria-label="Primary">
          <ul className="space-y-0.5">
            {NAV_ITEMS.map(({ label, icon: Icon, to, end }) => (
              <li key={label}>
                <NavLink
                  to={to}
                  end={end}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    `${ITEM_BASE} ${
                      isActive
                        ? 'bg-accent-soft text-accent'
                        : 'text-ink-soft hover:bg-surface-muted hover:text-ink'
                    }`
                  }
                >
                  <Icon size={17} aria-hidden="true" />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        {health ? (
          <div className="mt-4 border-t border-line pt-3">
            <ConnectionStatus status={health.status} onRetry={health.refresh} />
          </div>
        ) : null}
      </Dialog>
    </div>
  )
}
