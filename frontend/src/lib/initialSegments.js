/**
 * Draft synthetic audience segments entered on the create-campaign form and
 * submitted atomically with it through `CampaignCreate.segments`.
 *
 * A draft carries a client-side `id` purely so React can key it and so a
 * removal targets the right row after the list has been reordered by earlier
 * removals — it is never sent to the API. `serializeDraftSegments` builds each
 * request object from an explicit whitelist of the five user-supplied fields,
 * so `id`, `campaign_id`, `is_synthetic`, and timestamps cannot leak into the
 * payload even if a draft ever grows another property. Those are server-owned:
 * the API rejects them with a 422 rather than silently ignoring them.
 */

import { fromRows } from './listFields'

export const MAX_INITIAL_SEGMENTS = 5

let counter = 0

/** A blank draft segment with a stable client-side identity. */
export function createDraftSegment() {
  counter += 1
  return {
    id: `draft-segment-${counter}`,
    name: '',
    perspective: '',
    priorities: [],
    concerns: [],
    informationNeeds: [],
  }
}

/**
 * Collapse drafts into `AudienceSegmentCreate` payloads.
 *
 * Trimming and empty-row dropping mirror what the API would do anyway; doing
 * it here keeps the request identical to what the user sees on screen.
 */
export function serializeDraftSegments(drafts) {
  return drafts.map((draft) => ({
    name: draft.name.trim(),
    perspective: draft.perspective.trim(),
    priorities: fromRows(draft.priorities),
    concerns: fromRows(draft.concerns),
    information_needs: fromRows(draft.informationNeeds),
  }))
}

/**
 * Check drafts before submitting, returning a human-readable message or
 * `null` when they are fine.
 *
 * Catching a duplicate name here rather than letting the API's
 * case-insensitive uniqueness constraint reject the whole create is the
 * difference between "segments 2 and 4 are both called 'Evening Commuters'"
 * and a rolled-back request with a generic conflict message.
 */
export function validateDraftSegments(drafts) {
  if (drafts.length > MAX_INITIAL_SEGMENTS) {
    return `A new campaign can start with at most ${MAX_INITIAL_SEGMENTS} audience segments. Remove one, or add the rest from the campaign's detail page after creating it.`
  }

  const seenNames = new Map()

  for (const [index, draft] of drafts.entries()) {
    const position = index + 1
    const name = draft.name.trim()
    const perspective = draft.perspective.trim()

    if (!name || !perspective) {
      return `Audience segment ${position} needs both a name and a perspective. Fill it in, or remove it with its Remove button.`
    }

    const key = name.toLowerCase()
    if (seenNames.has(key)) {
      return `Audience segments ${seenNames.get(key)} and ${position} are both named “${name}”. Segment names must be unique within a campaign, ignoring capitalisation.`
    }
    seenNames.set(key, position)
  }

  return null
}
