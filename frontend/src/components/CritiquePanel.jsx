import Chip from './Chip'
import { CRITIQUE_DIMENSIONS, RATING_PRESENTATION } from '../lib/messageStudio'

/**
 * The critic's structured assessment of one variant.
 *
 * Ratings are ordinal (`strong`/`adequate`/`weak`) with a written rubric —
 * never numeric scores — and are labelled as *model judgments*, because that
 * is what they are. Every rating renders its reasoning as text beside it, so
 * the panel is fully readable without relying on the chip colour.
 *
 * @param {{critique: object|null}} props critique is a CritiqueResultV1.
 */
export default function CritiquePanel({ critique }) {
  if (!critique) {
    return (
      <p className="text-sm text-ink-muted">
        This variant was not critiqued — the critique stage did not complete for this run.
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-line bg-surface-muted p-3">
        <h4 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
          Model assessment
        </h4>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{critique.summary}</p>
      </div>

      <dl className="grid gap-2.5">
        {CRITIQUE_DIMENSIONS.map(({ key, label }) => {
          const judgment = critique[key]
          if (!judgment) return null
          const rating = RATING_PRESENTATION[judgment.rating] ?? {
            label: judgment.rating,
            tone: 'neutral',
          }
          return (
            <div
              key={key}
              className="flex flex-col gap-1 border-b border-line pb-2.5 last:border-b-0 last:pb-0 sm:flex-row sm:items-start sm:gap-3"
            >
              <dt className="flex shrink-0 items-center gap-2 sm:w-56">
                <Chip tone={rating.tone}>{rating.label}</Chip>
                <span className="text-sm font-medium text-ink">{label}</span>
              </dt>
              <dd className="min-w-0 text-sm leading-relaxed text-ink-soft">
                {judgment.reasoning}
              </dd>
            </div>
          )
        })}
      </dl>

      {critique.requires_revision ? (
        <div className="rounded-md border border-caution/25 bg-caution-soft p-3">
          <h4 className="text-[11px] font-semibold tracking-wider text-caution uppercase">
            Revision instructions
          </h4>
          <ul className="mt-1.5 space-y-1">
            {critique.revision_instructions.map((instruction) => (
              <li key={instruction} className="flex gap-2 text-sm leading-relaxed text-ink-soft">
                <span className="mt-2 size-1 shrink-0 rounded-full bg-caution" aria-hidden="true" />
                <span className="break-words">{instruction}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">
          The critic requested no revision for this variant.
        </p>
      )}
    </div>
  )
}
