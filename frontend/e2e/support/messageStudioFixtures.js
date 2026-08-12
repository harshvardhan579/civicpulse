/**
 * Controlled Message Studio fixtures, shaped exactly like the real payloads.
 *
 * Shared by the state and responsive acceptance specs. Anything served from
 * here is a **test-controlled response**, never evidence about the live
 * backend — the live path is proved in `message-studio-acceptance.spec.js`.
 *
 * Not a spec file: Playwright's default `testMatch` only picks up
 * `*.spec.js` / `*.test.js`, so this module is imported, never run.
 */

export const CONFIG = {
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

export const CONFIG_UNCONFIGURED = {
  ...CONFIG,
  provider: 'disabled',
  configured: false,
  is_deterministic_demo: false,
}

const segment = (id, name, perspective, campaignId = 'fx-1') => ({
  id,
  campaign_id: campaignId,
  name,
  perspective,
  priorities: [],
  concerns: [],
  information_needs: [],
  is_synthetic: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
})

export const CAMPAIGN = {
  id: 'fx-1',
  title: 'Fictional Safe Routes to School Initiative — Cedar Hollow',
  issue_area: 'Public infrastructure & pedestrian safety',
  jurisdiction: 'Cedar Hollow (fictional municipality)',
  status: 'ready',
  is_synthetic: true,
  segment_count: 2,
  objective: 'Reduce pedestrian risk on the highest-incident school routes this cycle.',
  background: 'Synthetic scenario context.',
  proposed_action: 'Propose a phased crosswalk and signal-timing upgrade.',
  key_facts: [],
  guardrails: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  segments: [
    segment('fx-s1', 'Daily Transit Riders', 'Synthetic perspective: relies on transit on weekdays.'),
    segment('fx-s2', 'School-Route Safety Partners', 'Synthetic perspective: coordinates safe routes.'),
  ],
}

export const CAMPAIGN_NO_SEGMENTS = {
  ...CAMPAIGN,
  id: 'fx-2',
  title: 'Fictional Riverfront Lighting Study',
  segment_count: 0,
  segments: [],
}

export const SHOWCASE = { ...CAMPAIGN, id: 'fx-3', protection: 'showcase' }

export const LONG_SEGMENT_NAME =
  'Synthetic Weekday Morning School-Route Crossing Guards, Volunteer Coordinators and ' +
  'Long-Standing Neighbourhood Association Representatives'

export const LONG_CAMPAIGN = {
  ...CAMPAIGN,
  id: 'fx-4',
  title:
    'Fictional Cedar Hollow Comprehensive Neighbourhood Crossing, Signal Timing and Pedestrian ' +
    'Refuge Modernisation Initiative for the Synthetic 2026 Budget Cycle',
  jurisdiction: 'Cedar Hollow Northwestern Riverfront Planning District (fictional municipality)',
  issue_area: 'Public infrastructure, pedestrian safety and neighbourhood transport planning',
  segment_count: 2,
  segments: [
    segment(
      'fx-s9',
      LONG_SEGMENT_NAME,
      'Synthetic perspective: coordinates volunteer crossing coverage across several fictional school routes each weekday morning and evening.',
      'fx-4',
    ),
    segment(
      'fx-s10',
      'Riverside Evening Commuters and Late-Shift Hospital Support Staff Association',
      'Synthetic perspective: crosses the fictional bridge after dark on the way to and from late shifts.',
      'fx-4',
    ),
  ],
}

export const CAMPAIGNS = {
  items: [CAMPAIGN, CAMPAIGN_NO_SEGMENTS, SHOWCASE, LONG_CAMPAIGN],
  total: 4,
  limit: 100,
  offset: 0,
}

export const EMPTY_CAMPAIGNS = { items: [], total: 0, limit: 100, offset: 0 }

export const run = (over) => ({
  id: 'fx-run-1',
  campaign_id: 'fx-1',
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
  variant_count: 4,
  is_stale: false,
  ...over,
})

export const RUNS = { items: [run()], total: 1, limit: 10, offset: 0 }

/** Three runs in the API's own `created_at DESC, id DESC` order. */
export const ORDERED_RUNS = {
  items: [
    run({ id: 'fx-run-a', channel: 'flyer_blurb', objective: 'invite_feedback' }),
    run({
      id: 'fx-run-b',
      status: 'partial',
      retry_of_run_id: 'fx-run-c',
      variant_count: 3,
      started_at: '2026-08-11T14:05:00Z',
      created_at: '2026-08-11T14:05:00Z',
    }),
    run({
      id: 'fx-run-c',
      channel: 'faq_answer',
      objective: 'answer_common_question',
      status: 'failed',
      variant_count: 0,
      variants_per_segment: 1,
      started_at: '2026-08-10T08:00:00Z',
      created_at: '2026-08-10T08:00:00Z',
    }),
  ],
  total: 3,
  limit: 10,
  offset: 0,
}

export const NO_RUNS = { items: [], total: 0, limit: 10, offset: 0 }

/**
 * The supported API failure shape.
 *
 * `ErrorResponse.detail` is a **string** (backend/app/schemas/common.py), and
 * the sentence is one CivicPulse wrote — here the real
 * `ProviderTimeoutError.safe_message` from backend/app/ai/provider.py. A raw
 * provider exception string is never returned by the API and so must never be
 * simulated as if it were.
 */
export const FAILURE_BODY = { detail: 'The AI provider did not respond in time.' }

export const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const BY_ID = {
  'fx-1': CAMPAIGN,
  'fx-2': CAMPAIGN_NO_SEGMENTS,
  'fx-3': SHOWCASE,
  'fx-4': LONG_CAMPAIGN,
}

/**
 * Serve the studio's reads from fixtures.
 *
 * `never` names routes to hold open indefinitely so a loading state can be
 * observed; Playwright tears the context down at test end, so nothing leaks.
 */
export async function installStudioReads(
  page,
  { config = CONFIG, campaigns = CAMPAIGNS, runs = RUNS, never = [] } = {},
) {
  const hold = (name, handler) => (never.includes(name) ? () => {} : handler)

  await page.route('**/api/v1/message-studio/config', hold('config', (r) => json(r, config)))
  await page.route('**/api/v1/campaigns?**', hold('campaigns', (r) => json(r, campaigns)))
  await page.route('**/api/v1/campaigns/*/message-runs**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return hold('runs', (r) => json(r, runs))(route)
  })
  for (const [id, body] of Object.entries(BY_ID)) {
    await page.route(`**/api/v1/campaigns/${id}`, hold('campaign', (r) => json(r, body)))
  }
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

/** Collect console errors, React warnings and uncaught page errors. */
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
