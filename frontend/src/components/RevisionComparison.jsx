import ClaimCheck from './ClaimCheck'

/**
 * The original draft beside the bounded revision that replaced it.
 *
 * **Both texts in full, never a computed diff.** A character or word diff over
 * model output invents emphasis: it marks incidental rewording as prominently
 * as the removal of an unsupported figure, and a reviewer reads the highlights
 * as the system's judgement of what mattered. Showing both texts and letting a
 * person compare them claims nothing.
 *
 * Two columns only where there is room for two readable measures; stacked
 * below `md`, where side-by-side would give each column about 20 characters.
 *
 * @param {{variant: object}} props
 */
export default function RevisionComparison({ variant }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section aria-labelledby={`original-${variant.id}`} className="min-w-0">
        <h5 id={`original-${variant.id}`} className="text-xs font-medium text-ink-muted">
          Original AI draft
        </h5>
        <p className="mt-1.5 border-l-2 border-line-strong pl-3 text-sm leading-relaxed break-words whitespace-pre-line text-ink-soft">
          {variant.original_text}
        </p>
        <div className="mt-2.5">
          <ClaimCheck scan={variant.original_claim_scan} label="Claim scan — original" />
        </div>
      </section>

      <section aria-labelledby={`revised-${variant.id}`} className="min-w-0">
        <h5 id={`revised-${variant.id}`} className="text-xs font-medium text-ink-muted">
          After the bounded revision
        </h5>
        <p className="mt-1.5 border-l-2 border-accent pl-3 text-sm leading-relaxed break-words whitespace-pre-line text-ink">
          {variant.revised_text}
        </p>
        <div className="mt-2.5">
          <ClaimCheck scan={variant.revised_claim_scan} label="Claim scan — revision" />
        </div>
      </section>
    </div>
  )
}
