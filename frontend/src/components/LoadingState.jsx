import { Loader2 } from 'lucide-react'

/** Reusable loading indicator. No invented data is ever shown while loading. */
export default function LoadingState({ label = 'Loading…' }) {
  return (
    <div role="status" className="flex items-center gap-2.5 px-1 py-8 text-sm text-ink-muted">
      <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {label}
    </div>
  )
}
