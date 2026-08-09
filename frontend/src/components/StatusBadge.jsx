const PRESENTATION = {
  draft: { label: 'Draft', className: 'border-line-strong bg-surface-muted text-ink-soft' },
  ready: { label: 'Ready', className: 'border-positive/25 bg-positive-soft text-positive' },
  archived: { label: 'Archived', className: 'border-line bg-surface text-ink-muted' },
}

/** Campaign lifecycle status badge. Label text carries the meaning, not color alone. */
export default function StatusBadge({ status }) {
  const { label, className } = PRESENTATION[status] ?? {
    label: status,
    className: 'border-line bg-surface text-ink-soft',
  }
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${className}`}
    >
      {label}
    </span>
  )
}
