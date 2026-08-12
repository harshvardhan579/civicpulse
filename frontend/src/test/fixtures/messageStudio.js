/** Shared Message Studio fixtures shaped exactly like the real API payloads. */

export const CONFIG_FAKE = {
  provider: 'fake',
  model: '',
  configured: true,
  is_deterministic_demo: true,
  channels: ['community_update', 'flyer_blurb', 'faq_answer'],
  objectives: ['explain_proposal', 'invite_feedback', 'answer_common_question'],
  max_segments_per_run: 3,
  max_variants_per_segment: 2,
  max_provider_calls_per_run: 3,
  prompt_version: '2026.08-p1',
  schema_version: 'v1',
}

export const CONFIG_OPENAI = {
  ...CONFIG_FAKE,
  provider: 'openai',
  model: 'gpt-4o-mini',
  is_deterministic_demo: false,
}

export const CONFIG_DISABLED = {
  ...CONFIG_FAKE,
  provider: 'disabled',
  model: '',
  configured: false,
  is_deterministic_demo: false,
}

export const CAMPAIGN = {
  id: 'c1',
  title: 'Fictional Safe Routes to School Initiative',
  issue_area: 'Public infrastructure',
  jurisdiction: 'Cedar Hollow (fictional)',
  status: 'ready',
  is_synthetic: true,
  segment_count: 2,
  objective: 'Reduce pedestrian risk on the highest-incident routes this cycle.',
  background: 'Synthetic background describing the fictional scenario in detail.',
  proposed_action: 'Propose a phased crosswalk and signal-timing upgrade this cycle.',
  key_facts: ['Three crossings identified'],
  guardrails: ['No partisan framing'],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  segments: [
    {
      id: 's1',
      campaign_id: 'c1',
      name: 'Daily Transit Riders',
      perspective: 'Synthetic perspective: relies on transit for weekday trips.',
      priorities: [],
      concerns: [],
      information_needs: [],
      is_synthetic: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 's2',
      campaign_id: 'c1',
      name: 'School-Route Safety Partners',
      perspective: 'Synthetic perspective: coordinates safe walking routes.',
      priorities: [],
      concerns: [],
      information_needs: [],
      is_synthetic: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
}

export const CAMPAIGN_LIST = { items: [CAMPAIGN], total: 1, limit: 100, offset: 0 }

export const EMPTY_CAMPAIGN_LIST = { items: [], total: 0, limit: 100, offset: 0 }

/** A second campaign, so switching between two can be exercised. */
export const OTHER_CAMPAIGN = {
  ...CAMPAIGN,
  id: 'c2',
  title: 'Fictional Riverside Crossing Safety Initiative',
  segment_count: 1,
  segments: [
    {
      ...CAMPAIGN.segments[0],
      id: 's9',
      campaign_id: 'c2',
      name: 'Riverside Evening Walkers',
      perspective: 'Synthetic perspective: crosses the fictional bridge after dark.',
    },
  ],
}

export const TWO_CAMPAIGN_LIST = {
  items: [CAMPAIGN, OTHER_CAMPAIGN],
  total: 2,
  limit: 100,
  offset: 0,
}

/** A stored brief that has no audience segments yet. */
export const CAMPAIGN_NO_SEGMENTS = {
  ...CAMPAIGN,
  id: 'c3',
  title: 'Fictional Riverfront Lighting Study',
  segment_count: 0,
  segments: [],
}

/** Exactly one eligible segment. */
export const CAMPAIGN_ONE_SEGMENT = {
  ...CAMPAIGN,
  id: 'c4',
  segment_count: 1,
  segments: [CAMPAIGN.segments[0]],
}

/** Four segments, so the maximum of three can actually be reached. */
export const CAMPAIGN_FOUR_SEGMENTS = {
  ...CAMPAIGN,
  id: 'c5',
  segment_count: 4,
  segments: [
    ...CAMPAIGN.segments,
    {
      ...CAMPAIGN.segments[0],
      id: 's3',
      name: 'Evening Shift Workers',
      perspective: 'Synthetic perspective: travels the corridor after dark.',
    },
    {
      ...CAMPAIGN.segments[0],
      id: 's4',
      name: 'Local Small Business Owners',
      perspective: 'Synthetic perspective: relies on foot traffic along the route.',
    },
  ],
}

export const LONG_CAMPAIGN_TITLE =
  'Fictional Cedar Hollow Comprehensive Neighbourhood Crossing, Signal Timing and Pedestrian ' +
  'Refuge Modernisation Initiative for the Synthetic 2026 Budget Cycle'

export const LONG_SEGMENT_NAME =
  'Synthetic Weekday Morning School-Route Crossing Guards, Volunteer Coordinators and Long-Standing ' +
  'Neighbourhood Association Representatives'

/** Long, unbroken identity strings, for wrapping and truncation checks. */
export const LONG_CAMPAIGN = {
  ...CAMPAIGN,
  id: 'c6',
  title: LONG_CAMPAIGN_TITLE,
  segment_count: 1,
  segments: [{ ...CAMPAIGN.segments[0], name: LONG_SEGMENT_NAME }],
}

/** The read-only showcase campaign, which the backend refuses to mutate. */
export const PROTECTED_CAMPAIGN = { ...CAMPAIGN, id: 'c7', protection: 'showcase' }

function judgment(rating, reasoning) {
  return { rating, reasoning }
}

export function critique({ requiresRevision = false } = {}) {
  return {
    schema_version: 'v1',
    grounding: judgment(requiresRevision ? 'weak' : 'strong', 'Grounding reasoning text.'),
    clarity: judgment('strong', 'Clarity reasoning text.'),
    specificity: judgment('adequate', 'Specificity reasoning text.'),
    segment_relevance: judgment('strong', 'Segment relevance reasoning text.'),
    tone_channel_fit: judgment('strong', 'Tone and channel reasoning text.'),
    unsupported_claim_risk: judgment(
      requiresRevision ? 'weak' : 'strong',
      'Unsupported claim reasoning text.',
    ),
    safety_manipulation_risk: judgment('strong', 'Safety reasoning text.'),
    requires_revision: requiresRevision,
    revision_instructions: requiresRevision ? ['Remove the resident count.'] : [],
    summary: requiresRevision ? 'Materially unsupported quantities.' : 'Grounded and clear.',
  }
}

export const CLEAN_SCAN = {
  schema_version: 'v1',
  flagged: false,
  findings: [],
  scanned_token_count: 2,
}

export const FLAGGED_SCAN = {
  schema_version: 'v1',
  flagged: true,
  findings: [{ raw: '8,400', normalized: '8400', kind: 'number' }],
  scanned_token_count: 3,
}

export function variant(overrides = {}) {
  return {
    id: 'v1',
    run_id: 'r1',
    audience_segment_id: 's1',
    segment_name_snapshot: 'Daily Transit Riders',
    variant_index: 1,
    workflow_status: 'critiqued',
    original_text: 'Community update: the original generated candidate for transit riders.',
    original_rationale: 'Written for Daily Transit Riders because of their stated perspective.',
    critique: critique(),
    revision_requested: false,
    revision_reason: 'No revision: the critic found no material problems.',
    revised_text: null,
    original_claim_scan: CLEAN_SCAN,
    revised_claim_scan: null,
    review_status: 'pending',
    human_edited_text: null,
    reviewed_at: null,
    edited_at: null,
    final_text: 'Community update: the original generated candidate for transit riders.',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

export const REVISED_VARIANT = variant({
  id: 'v2',
  variant_index: 2,
  workflow_status: 'revised',
  original_text: 'Community update: early planning suggests 8,400 residents could benefit.',
  critique: critique({ requiresRevision: true }),
  revision_requested: true,
  revision_reason: 'Revision requested: critic requested revision; unsupported numeric claim.',
  revised_text: 'Community update: the revised candidate with no unsupported figures.',
  original_claim_scan: FLAGGED_SCAN,
  revised_claim_scan: CLEAN_SCAN,
  final_text: 'Community update: the revised candidate with no unsupported figures.',
})

export function run(overrides = {}) {
  return {
    id: 'r1',
    campaign_id: 'c1',
    retry_of_run_id: null,
    status: 'succeeded',
    channel: 'community_update',
    objective: 'explain_proposal',
    variants_per_segment: 2,
    provider: 'fake',
    model: 'deterministic-v1',
    prompt_version: '2026.08-p1',
    schema_version: 'v1',
    error_code: null,
    error_message: null,
    started_at: '2026-01-01T00:00:00Z',
    finished_at: '2026-01-01T00:00:05Z',
    is_synthetic: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:05Z',
    variant_count: 2,
    is_stale: false,
    guidance: 'Keep it plain.',
    input_snapshot: {
      schema_version: 'v1',
      campaign_id: 'c1',
      campaign_title: 'Fictional Safe Routes to School Initiative',
      issue_area: 'Public infrastructure',
      jurisdiction: 'Cedar Hollow (fictional)',
      objective: 'Reduce pedestrian risk this cycle.',
      background: 'Synthetic background.',
      proposed_action: 'Propose a phased upgrade.',
      key_facts: ['Three crossings identified'],
      guardrails: ['No partisan framing'],
      segments: [
        { ref: 'segment_1', segment_id: 's1', name: 'Daily Transit Riders', perspective: 'p', priorities: [], concerns: [], information_needs: [] },
      ],
      channel: 'community_update',
      message_objective: 'explain_proposal',
      guidance: 'Keep it plain.',
      synthetic_declaration: 'All content is fictional and synthetic.',
    },
    provider_metadata: {
      schema_version: 'v1',
      provider: 'fake',
      model: 'deterministic-v1',
      generation: { input_tokens: 80, output_tokens: 50, total_tokens: 130, latency_ms: null },
      critique: { input_tokens: 80, output_tokens: 50, total_tokens: 130, latency_ms: null },
      revision: { input_tokens: 40, output_tokens: 25, total_tokens: 65, latency_ms: null },
      total: { input_tokens: 200, output_tokens: 125, total_tokens: 325, latency_ms: null },
      provider_call_count: 3,
    },
    variants: [variant(), REVISED_VARIANT],
    ...overrides,
  }
}

export const RUN_LIST = { items: [run()], total: 1, limit: 10, offset: 0 }

export const EMPTY_RUN_LIST = { items: [], total: 0, limit: 10, offset: 0 }

/**
 * Three runs exactly as the API returns them: `created_at DESC, id DESC`.
 *
 * Deliberately *not* in any other natural order — `flyer_blurb` sorts before
 * `community_update` alphabetically and the middle entry is the failed one —
 * so a component that re-sorted by anything at all would produce a different
 * sequence and be caught.
 */
export const ORDERED_RUN_LIST = {
  items: [
    run({
      id: 'r-newest',
      channel: 'flyer_blurb',
      objective: 'invite_feedback',
      status: 'succeeded',
      variant_count: 4,
      variants_per_segment: 2,
      started_at: '2026-08-12T09:37:00Z',
      created_at: '2026-08-12T09:37:00Z',
    }),
    run({
      id: 'r-middle',
      channel: 'community_update',
      objective: 'explain_proposal',
      status: 'failed',
      variant_count: 0,
      variants_per_segment: 1,
      started_at: '2026-08-11T14:05:00Z',
      created_at: '2026-08-11T14:05:00Z',
    }),
    run({
      id: 'r-oldest',
      channel: 'faq_answer',
      objective: 'answer_common_question',
      status: 'partial',
      retry_of_run_id: 'r-middle',
      variant_count: 1,
      variants_per_segment: 1,
      started_at: '2026-08-10T08:00:00Z',
      created_at: '2026-08-10T08:00:00Z',
    }),
  ],
  total: 3,
  limit: 10,
  offset: 0,
}
