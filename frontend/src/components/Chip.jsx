const TONES = {
  neutral: 'border-line-strong bg-surface-muted text-ink-soft',
  positive: 'border-positive/25 bg-positive-soft text-positive',
  caution: 'border-caution/25 bg-caution-soft text-caution',
  accent: 'border-accent/25 bg-accent-soft text-accent',
}

/**
 * Compact status chip.
 *
 * Every chip renders its meaning as text; tone is supplementary. Nothing in
 * this UI may communicate state through colour alone.
 *
 * @param {{tone?: keyof TONES, icon?: import('react').ComponentType,
 *   children: import('react').ReactNode, title?: string}} props
 */
export default function Chip({ tone = 'neutral', icon: Icon, children, title }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[tone] ?? TONES.neutral}`}
    >
      {Icon ? <Icon size={12} aria-hidden="true" /> : null}
      {children}
    </span>
  )
}
