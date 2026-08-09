import { useRef } from 'react'
import { Plus, Trash2 } from 'lucide-react'

import { MAX_INITIAL_SEGMENTS, createDraftSegment } from '../lib/initialSegments'
import DynamicListField from './DynamicListField'

/**
 * Create-mode-only editor for the synthetic audience segments a campaign
 * starts with. Zero to `MAX_INITIAL_SEGMENTS` drafts, each carrying the same
 * five fields the segment dialog on the detail page collects, submitted with
 * the campaign in one atomic POST.
 *
 * Drafts are keyed by their own stable client-side id rather than by array
 * index, so removing the second of four segments leaves the other three
 * holding on to their inputs' state instead of shifting values up a row.
 *
 * Per-control accessible names are position-scoped ("Segment 2 name",
 * "Segment 2 priorities entry 1") because up to five identical field groups
 * can be on screen at once; the visible labels stay short.
 *
 * @param {{
 *   segments: object[],
 *   onChange: (segments: object[]) => void,
 * }} props
 */
export default function InitialSegmentsField({ segments, onChange }) {
  const lastAddedNameRef = useRef(null)
  const atMaximum = segments.length >= MAX_INITIAL_SEGMENTS

  function addSegment() {
    if (atMaximum) return
    onChange([...segments, createDraftSegment()])
    // The parent re-renders before this frame runs, so the ref is already
    // pointing at the newly added segment's name input.
    requestAnimationFrame(() => lastAddedNameRef.current?.focus())
  }

  function removeSegment(id) {
    onChange(segments.filter((segment) => segment.id !== id))
  }

  function updateSegment(id, patch) {
    onChange(segments.map((segment) => (segment.id === id ? { ...segment, ...patch } : segment)))
  }

  return (
    <section aria-labelledby="initial-segments-heading" className="border-t border-line pt-5">
      <h2 id="initial-segments-heading" className="text-sm font-medium text-ink">
        Initial synthetic audience segments (optional)
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
        Up to {MAX_INITIAL_SEGMENTS} segments, created together with the campaign in a single
        request. Each one is a synthetic perspective invented for this demo — a viewpoint, a
        priority, a worry — never a real or identifiable person, and never a demographic or
        party-affiliation profile. Leave this empty to add segments later from the campaign's
        detail page.
      </p>

      {segments.length > 0 ? (
        <div className="mt-4 space-y-4">
          {segments.map((segment, index) => {
            const position = index + 1
            const idPrefix = `initial-segment-${segment.id}`
            return (
              <div
                key={segment.id}
                role="group"
                aria-label={`Audience segment ${position}`}
                className="rounded-md border border-line bg-surface-muted p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-ink">Audience segment {position}</h3>
                  <button
                    type="button"
                    onClick={() => removeSegment(segment.id)}
                    aria-label={`Remove audience segment ${position}`}
                    className="shrink-0 rounded-md border border-line bg-surface p-2 text-ink-muted transition-colors hover:border-caution/40 hover:text-caution"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>

                <div className="mt-3 space-y-4">
                  <div>
                    <label htmlFor={`${idPrefix}-name`} className="text-sm font-medium text-ink">
                      Segment {position} name
                    </label>
                    <input
                      id={`${idPrefix}-name`}
                      ref={index === segments.length - 1 ? lastAddedNameRef : undefined}
                      type="text"
                      value={segment.name}
                      maxLength={120}
                      placeholder="Daily Transit Riders"
                      onChange={(event) => updateSegment(segment.id, { name: event.target.value })}
                      className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`${idPrefix}-perspective`}
                      className="text-sm font-medium text-ink"
                    >
                      Segment {position} perspective
                    </label>
                    <textarea
                      id={`${idPrefix}-perspective`}
                      rows={2}
                      value={segment.perspective}
                      maxLength={1000}
                      placeholder="Synthetic perspective: residents who rely on public transit for most weekday trips…"
                      onChange={(event) =>
                        updateSegment(segment.id, { perspective: event.target.value })
                      }
                      className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent"
                    />
                  </div>

                  <DynamicListField
                    label="Priorities"
                    entryLabelPrefix={`Segment ${position} priorities`}
                    description="What this synthetic audience wants prioritized."
                    rows={segment.priorities}
                    onChange={(rows) => updateSegment(segment.id, { priorities: rows })}
                    maxItems={8}
                    placeholder="e.g. Reliable weekday service"
                  />
                  <DynamicListField
                    label="Concerns"
                    entryLabelPrefix={`Segment ${position} concerns`}
                    description="What this synthetic audience worries about."
                    rows={segment.concerns}
                    onChange={(rows) => updateSegment(segment.id, { concerns: rows })}
                    maxItems={8}
                    placeholder="e.g. Cost of fare increases"
                  />
                  <DynamicListField
                    label="Information needs"
                    entryLabelPrefix={`Segment ${position} information needs`}
                    description="What this synthetic audience wants to know."
                    rows={segment.informationNeeds}
                    onChange={(rows) => updateSegment(segment.id, { informationNeeds: rows })}
                    maxItems={8}
                    placeholder="e.g. Timeline for route changes"
                  />
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      <button
        type="button"
        onClick={addSegment}
        disabled={atMaximum}
        className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-dashed border-line-strong px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line-strong disabled:hover:text-ink-soft"
      >
        <Plus size={13} aria-hidden="true" />
        Add audience segment
        <span className="text-ink-muted">
          ({segments.length}/{MAX_INITIAL_SEGMENTS})
        </span>
      </button>
      {atMaximum ? (
        <p className="mt-1.5 text-xs text-ink-muted">
          That is the maximum for a new campaign. More can be added from its detail page once it
          exists.
        </p>
      ) : null}
    </section>
  )
}
