import { FlaskConical } from 'lucide-react'

/** Marks fictional/synthetic content so it is never mistaken for real data. */
export default function SyntheticBadge({ label = 'Synthetic demo' }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent">
      <FlaskConical size={12} aria-hidden="true" />
      {label}
    </span>
  )
}
