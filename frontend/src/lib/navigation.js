import { ClipboardList, History, LayoutDashboard, Megaphone, MessageSquareText } from 'lucide-react'

/**
 * Single source of truth for primary navigation, shared by the desktop
 * sidebar and the mobile drawer so the two surfaces can never drift apart —
 * the earlier mobile nav bug (only 3 of 5 labels reachable) came from the
 * two surfaces defining their own item lists independently.
 *
 * Every entry is a real destination. The "Insights" placeholder that used to
 * sit at the end had no route and never had one; a navigation list that
 * advertises somewhere you cannot go is a promise the product does not keep,
 * and it cost both surfaces a disabled-item branch to render. Deferred work
 * belongs in the roadmap, not in the nav.
 */
export const NAV_ITEMS = [
  { label: 'Overview', icon: LayoutDashboard, to: '/', end: true },
  { label: 'Campaigns', icon: Megaphone, to: '/campaigns' },
  { label: 'Activity', icon: History, to: '/activity' },
  { label: 'Messages', icon: MessageSquareText, to: '/messages' },
  { label: 'Surveys', icon: ClipboardList, to: '/surveys' },
]
