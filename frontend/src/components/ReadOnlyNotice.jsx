import { Lock } from 'lucide-react'

import { SHOWCASE_READONLY_EXPLANATION } from '../lib/protection'

/**
 * Explains, in place, why the controls on this screen are unavailable.
 *
 * Rendered as visible text rather than a `title` tooltip: a tooltip is
 * unreachable on a touch device, which is exactly where a visitor is most
 * likely to tap a missing button and wonder why nothing happened.
 *
 * @param {{action?: string}} props `action` names what is unavailable here.
 */
export default function ReadOnlyNotice({ action }) {
  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-sm border-l-2 border-accent bg-accent-soft px-3 py-2.5 text-xs leading-relaxed text-ink-soft"
    >
      <Lock size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
      <span>
        {action ? <strong className="font-medium text-ink">{action} is unavailable. </strong> : null}
        {SHOWCASE_READONLY_EXPLANATION}
      </span>
    </p>
  )
}
