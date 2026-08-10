import { ChartLine, ClipboardList, History, LayoutDashboard, Megaphone, MessageSquareText } from 'lucide-react'

/**
 * Single source of truth for primary navigation, shared by the desktop
 * sidebar and the mobile drawer so the two surfaces can never drift apart —
 * the earlier mobile nav bug (only 3 of 5 labels reachable) came from the
 * two surfaces defining their own item lists independently.
 */
export const NAV_ITEMS = [
  { label: 'Overview', icon: LayoutDashboard, to: '/', end: true },
  { label: 'Campaigns', icon: Megaphone, to: '/campaigns' },
  { label: 'Activity', icon: History, to: '/activity' },
  { label: 'Messages', icon: MessageSquareText, to: '/messages' },
  { label: 'Surveys', icon: ClipboardList, to: '/surveys' },
  { label: 'Insights', icon: ChartLine },
]
