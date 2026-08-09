import { ShieldAlert, ShieldCheck } from 'lucide-react'

/**
 * Result of the deterministic unsupported numeric/date claim check.
 *
 * The copy here is deliberately precise. This check compares **digit-based**
 * numbers, percentages, currency, and years in the generated text against the
 * stored brief. It is not fact checking, it does not see qualitative claims or
 * invented names, and it does not read spelled-out word numbers in output.
 * Nothing in this component may imply otherwise.
 *
 * @param {{scan: object|null, label: string}} props scan is a ClaimScanResultV1.
 */
export default function ClaimCheck({ scan, label }) {
  if (!scan) return null

  const flagged = scan.flagged

  return (
    <div
      className={`rounded-md border p-3 ${
        flagged ? 'border-caution/25 bg-caution-soft' : 'border-line bg-surface-muted'
      }`}
    >
      <div className="flex items-start gap-2">
        <span className={flagged ? 'text-caution' : 'text-positive'} aria-hidden="true">
          {flagged ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />}
        </span>
        <div className="min-w-0">
          <h4 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            {label}
          </h4>
          <p className="mt-0.5 text-sm font-medium text-ink">
            {flagged
              ? 'Values absent from the stored brief were detected'
              : 'No unsupported digit-based numeric/date values detected'}
          </p>

          {flagged ? (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {scan.findings.map((finding) => (
                <li
                  key={`${finding.raw}-${finding.normalized}`}
                  className="rounded border border-caution/30 bg-surface px-2 py-0.5 font-mono text-xs text-caution"
                >
                  {finding.raw}
                  <span className="ml-1 text-ink-muted">({finding.kind})</span>
                </li>
              ))}
            </ul>
          ) : null}

          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            Deterministic check of digit-based numbers, percentages, currency, and years against
            the stored brief. It is not fact checking and does not detect unsupported qualitative
            claims or invented names.
          </p>
        </div>
      </div>
    </div>
  )
}
