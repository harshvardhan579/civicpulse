/**
 * Reusable empty-state block: icon, heading, description, and an optional action.
 *
 * @param {{icon: import('react').ComponentType, title: string, description: string,
 *   action?: import('react').ReactNode}} props
 */
export default function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-line-strong bg-surface-muted px-6 py-12 text-center">
      {Icon ? (
        <span
          className="grid size-10 place-items-center rounded-md border border-line bg-surface text-ink-muted"
          aria-hidden="true"
        >
          <Icon size={18} />
        </span>
      ) : null}
      <h3 className="mt-4 text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-ink-soft">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  )
}
