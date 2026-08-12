/**
 * Controlled Message Run Detail fixtures, shaped exactly like the real
 * payloads (`MessageRunDetail` / `MessageVariantResponse`).
 *
 * Anything served from here is a **test-controlled response**, never evidence
 * about the live backend. The real review and retry paths are proved in
 * `message-run-acceptance.spec.js`.
 *
 * Not a spec file: Playwright's default `testMatch` only collects
 * `*.spec.js` / `*.test.js`.
 */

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

const judgment = (rating, reasoning) => ({ rating, reasoning })

export const critique = ({ requiresRevision = false } = {}) => ({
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
})

export const ORIGINAL_TEXT =
  'Community update: the fictional crossing upgrade begins next quarter and the route stays open throughout.'
export const REVISED_TEXT =
  'Community update: the revised fictional candidate, with no figure absent from the stored brief.'

export const variant = (over = {}) => ({
  id: 'fx-v1',
  run_id: 'fx-run',
  audience_segment_id: 'fx-s1',
  segment_name_snapshot: 'Weekday Commuters',
  variant_index: 1,
  workflow_status: 'critiqued',
  original_text: ORIGINAL_TEXT,
  original_rationale: 'Written for Weekday Commuters because of their stated synthetic perspective.',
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
  final_text: ORIGINAL_TEXT,
  created_at: '2026-08-12T09:37:00Z',
  updated_at: '2026-08-12T09:37:00Z',
  ...over,
})

export const REVISED_VARIANT = variant({
  id: 'fx-v2',
  variant_index: 2,
  workflow_status: 'revised',
  original_text: 'Community update: early planning suggests 8,400 residents could benefit.',
  critique: critique({ requiresRevision: true }),
  revision_requested: true,
  revision_reason: 'Revision requested: critic requested revision; unsupported numeric claim.',
  revised_text: REVISED_TEXT,
  original_claim_scan: FLAGGED_SCAN,
  revised_claim_scan: CLEAN_SCAN,
  final_text: REVISED_TEXT,
})

export const LONG_CAMPAIGN_TITLE =
  'Fictional Cedar Hollow Comprehensive Neighbourhood Crossing, Signal Timing and Pedestrian ' +
  'Refuge Modernisation Initiative for the Synthetic 2026 Budget Cycle'

export const LONG_SEGMENT_NAME =
  'Synthetic Weekday Morning School-Route Crossing Guards, Volunteer Coordinators and ' +
  'Long-Standing Neighbourhood Association Representatives'

export const LONG_TEXT = `${'A wholly synthetic sentence describing the fictional crossing works in unremarkable detail. '.repeat(6)}`.trim()

export const run = (over = {}) => ({
  id: 'fx-run',
  campaign_id: 'fx-c1',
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
  started_at: '2026-08-12T09:37:00Z',
  finished_at: '2026-08-12T09:37:05Z',
  is_synthetic: true,
  created_at: '2026-08-12T09:37:00Z',
  updated_at: '2026-08-12T09:37:05Z',
  variant_count: 2,
  is_stale: false,
  guidance: 'Keep it plain and practical.',
  input_snapshot: {
    schema_version: 'v1',
    campaign_id: 'fx-c1',
    campaign_title: 'Fictional Riverside Crossing Safety Initiative',
    issue_area: 'Public infrastructure & pedestrian safety',
    jurisdiction: 'Riverside (fictional municipality)',
    objective: 'Reduce pedestrian risk this fictional cycle.',
    background: 'Synthetic background.',
    proposed_action: 'Propose a phased upgrade.',
    key_facts: [],
    guardrails: [],
    segments: [
      {
        ref: 'segment_1',
        segment_id: 'fx-s1',
        name: 'Weekday Commuters',
        perspective: 'p',
        priorities: [],
        concerns: [],
        information_needs: [],
      },
    ],
    channel: 'community_update',
    message_objective: 'explain_proposal',
    guidance: 'Keep it plain and practical.',
    synthetic_declaration: 'All content is fictional and synthetic.',
  },
  provider_metadata: {
    schema_version: 'v1',
    provider: 'fake',
    model: 'deterministic-v1',
    generation: { input_tokens: 80, output_tokens: 50, total_tokens: 130, latency_ms: null },
    critique: { input_tokens: 80, output_tokens: 50, total_tokens: 130, latency_ms: null },
    total: { input_tokens: 160, output_tokens: 100, total_tokens: 260, latency_ms: null },
    provider_call_count: 2,
  },
  variants: [variant(), REVISED_VARIANT],
  ...over,
})

export const ORDINARY_CAMPAIGN = {
  id: 'fx-c1',
  title: 'Fictional Riverside Crossing Safety Initiative',
  protection: 'none',
}

export const SHOWCASE_CAMPAIGN = { ...ORDINARY_CAMPAIGN, protection: 'showcase' }

/**
 * The supported API failure shape.
 *
 * `ErrorResponse.detail` is a **string** (backend/app/schemas/common.py) and
 * the sentence is one CivicPulse wrote. A raw provider exception string is
 * never returned by the API and so must never be simulated as if it were.
 */
export const CONFLICT_BODY = {
  detail: 'Only variants from a completed or partial run can be reviewed.',
}
export const RETRY_CONFLICT_BODY = {
  detail:
    'This run has already been retried. Retry its replacement instead, so attempts form a single ordered chain.',
}

export const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/**
 * Serve one run and its campaign from fixtures.
 *
 * `never` holds a route open indefinitely so a loading state can be observed;
 * Playwright tears the context down at test end, so nothing leaks.
 */
export async function installRun(
  page,
  { body = run(), campaign = ORDINARY_CAMPAIGN, status = 200, never = [] } = {},
) {
  await page.route('**/api/v1/message-runs/fx-run', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    if (never.includes('run')) return
    return json(route, body, status)
  })
  await page.route('**/api/v1/campaigns/fx-c1', (route) => {
    if (never.includes('campaign')) return
    return json(route, campaign)
  })
}

/** Collect every non-GET request the page attempts, to prove read-only states. */
export function countMutations(page) {
  const attempts = []
  page.on('request', (request) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      attempts.push(`${request.method()} ${request.url()}`)
    }
  })
  return attempts
}

export function watchBrowser(page) {
  const record = { consoleErrors: [], reactWarnings: [], pageErrors: [] }
  page.on('console', (message) => {
    if (message.type() === 'error') record.consoleErrors.push(message.text())
    if (
      message.type() === 'warning' &&
      /React|Warning:|validateDOMNesting|key prop/i.test(message.text())
    ) {
      record.reactWarnings.push(message.text())
    }
  })
  page.on('pageerror', (error) => record.pageErrors.push(String(error)))
  return record
}
