import { useState } from 'react'
import { Menu } from 'lucide-react'
import { NavLink } from 'react-router-dom'

import { NAV_ITEMS } from '../lib/navigation'
import Dialog from './Dialog'

const ITEM_BASE = 'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors'

/**
 * Mobile navigation trigger + drawer, built on the shared `Dialog` so it
 * gets the same focus trap, Escape-to-close, and portal behavior as every
 * other overlay in the app. Every item from `NAV_ITEMS` is listed here —
 * active routes and planned ones alike — so nothing is hidden or requires
 * horizontal scrolling to discover on a small screen.
 */
export default function MobileNav() {
  const [open, setOpen] = useState(false)

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation menu"
        className="grid size-9 shrink-0 place-items-center rounded-md border border-line bg-surface text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
      >
        <Menu size={18} aria-hidden="true" />
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} title="Menu" widthClassName="max-w-xs">
        <nav aria-label="Primary">
          <ul className="space-y-1">
            {NAV_ITEMS.map(({ label, icon: Icon, to, end }) => (
              <li key={label}>
                {to ? (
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
                ) : (
                  <span
                    className={`${ITEM_BASE} cursor-default justify-between text-ink-muted`}
                    aria-disabled="true"
                    title="Planned for a later phase"
                  >
                    <span className="flex items-center gap-3">
                      <Icon size={17} aria-hidden="true" />
                      {label}
                    </span>
                    <span className="rounded border border-line px-1.5 py-px text-[10px] tracking-wide text-ink-muted uppercase">
                      Later
                    </span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </Dialog>
    </div>
  )
}
