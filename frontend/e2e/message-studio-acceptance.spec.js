import { expect, test } from '@playwright/test'

/**
 * Message Studio Phase 5 acceptance, against the live Docker stack with
 * `LLM_PROVIDER=fake` and `SURVEY_ANALYZER_PROVIDER=fake`.
 *
 * **The success path is real.** The real frontend talks to the real API and
 * the real database, and the deterministic fake provider produces the run.
 * The creation POST is observed and, for one moment, *held* on a promise
 * barrier so the pending state can be inspected — then continued to the
 * backend. Its response is never fulfilled or replaced by this spec, so a
 * 201 here is a 201 the backend actually produced.
 *
 * Test-data safety: everything is named `P5B-<run>` and removed through the
 * UI's own delete flow, which cascades the run and its variants. `afterEach`
 * is a net for a run that fails earlier and matches by exact title only, so a
 * seeded or showcase campaign can never be a target.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN = Date.now().toString(36)
const TITLE = `P5B-${RUN} Riverside Crossing Message Acceptance`
const OTHER_TITLE = `P5B-${RUN} Second Brief For Scope Checking`
const SEGMENT_A = `P5B-${RUN} Weekday Commuters`
const SEGMENT_B = `P5B-${RUN} Neighbourhood Volunteers`
const OTHER_SEGMENT = `P5B-${RUN} Riverside Evening Walkers`

/** Typed with surrounding whitespace so the contract's stripping is observable. */
const GUIDANCE_LINE_ONE = 'Keep it plain and practical.'
const GUIDANCE_LINE_TWO = 'Lead with the fictional timeline.'

/** Collects everything the browser complains about, for one assertion at the end. */
function watch(page) {
  const record = { consoleErrors: [], reactWarnings: [], pageErrors: [], failed: [], external: [] }
  page.on('console', (message) => {
    const text = message.text()
    if (message.type() === 'error') record.consoleErrors.push(text)
    if (message.type() === 'warning' && /React|Warning:|validateDOMNesting|key prop/i.test(text)) {
      record.reactWarnings.push(text)
    }
  })
  page.on('pageerror', (error) => record.pageErrors.push(String(error)))
  page.on('requestfailed', (request) =>
    record.failed.push(`${request.method()} ${request.url()} — ${request.failure()?.errorText}`),
  )
  page.on('request', (request) => {
    const host = new URL(request.url()).host
    if (host !== 'localhost:5173' && host !== 'localhost:8000') record.external.push(request.url())
  })
  return record
}

/** Record every client-side navigation react-router performs. */
async function instrumentNavigation(page) {
  await page.evaluate(() => {
    window.__navigations = []
    const push = history.pushState.bind(history)
    history.pushState = (state, unused, url) => {
      window.__navigations.push(String(url))
      return push(state, unused, url)
    }
  })
}

async function createCampaign(page, title, objective) {
  await page.goto('/campaigns/new')
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('Issue area').fill('Public infrastructure & pedestrian safety')
  await page.getByLabel('Jurisdiction').fill('Riverside (fictional municipality)')
  await page.getByLabel('Objective').fill(objective)
  await page
    .getByLabel('Background')
    .fill('A wholly fictional synthetic scenario created by an automated acceptance run.')
  await page
    .getByLabel('Proposed action')
    .fill('Propose a phased crosswalk upgrade in this fictional municipality.')
  await page.getByRole('button', { name: 'Create campaign' }).click()
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  return page.url().split('/campaigns/')[1]
}

async function addSegment(page, name, perspective) {
  await page.getByRole('button', { name: 'Add segment' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Perspective').fill(perspective)
  await dialog.getByRole('button', { name: 'Add segment' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
}

test.afterEach(async ({ request }) => {
  const response = await request.get(
    `${API_BASE_URL}/api/v1/campaigns?q=${encodeURIComponent(RUN)}&limit=10`,
  )
  if (!response.ok()) return
  for (const campaign of (await response.json()).items) {
    if (campaign.title === TITLE || campaign.title === OTHER_TITLE) {
      await request.delete(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
    }
  }
})

test('generates one real run from the studio, then keeps campaign scope, history and protection intact', async ({
  page,
  request,
}) => {
  const seen = watch(page)

  // 2–5. Two isolated synthetic campaigns, built through the UI. The second
  //      exists only to prove campaign switching later.
  const campaignId = await createCampaign(
    page,
    TITLE,
    'Prove the studio generates, persists and scopes a run correctly.',
  )
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')
  await addSegment(page, SEGMENT_B, 'Synthetic perspective: helps coordinate safe walking routes.')

  const otherId = await createCampaign(page, OTHER_TITLE, 'A second fictional brief for scope checks.')
  await addSegment(page, OTHER_SEGMENT, 'Synthetic perspective: crosses the fictional bridge after dark.')

  // 6–8. Reach Messages through the desktop navigation, then scope to the
  //      campaign through its own supported entry point.
  await page.goto(`/campaigns/${campaignId}`)
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Messages' })
    .click()
  await expect(page.getByRole('heading', { name: 'Message Studio', level: 1 })).toBeVisible()

  await page.goto(`/campaigns/${campaignId}`)
  await page.getByRole('link', { name: 'Open Message Studio' }).click()
  await expect(page).toHaveURL(new RegExp(`/messages\\?campaign=${campaignId}$`))
  await expect(page.getByLabel('Select a campaign')).toHaveValue(campaignId)
  // Scoped to the visible context block: `getByText` alone would resolve the
  // matching (hidden) <option> inside the select first.
  await expect(page.locator('p').filter({ hasText: TITLE }).first()).toBeVisible()
  await expect(page.getByText('Deterministic AI demo')).toBeVisible()

  // 9–12. Real semantic controls, supported values only.
  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel(new RegExp(SEGMENT_B)).check()
  await page.getByLabel('Channel').selectOption('faq_answer')
  await page.getByLabel('Message objective').selectOption('invite_feedback')
  await page.getByLabel('Variants per segment').selectOption('2')
  await expect(page.getByText('4 variants')).toBeVisible()

  // 13–16. Enter inside the multiline field adds a line break; it never submits.
  const guidance = page.getByLabel(/Creative guidance/)
  await guidance.focus()
  await expect(guidance).toBeFocused()
  await page.keyboard.type(`  ${GUIDANCE_LINE_ONE}`)
  await page.keyboard.press('Enter')
  await page.keyboard.type(`${GUIDANCE_LINE_TWO}  `)
  const typed = await guidance.inputValue()
  expect(typed).toContain('\n')
  expect(typed).toBe(`  ${GUIDANCE_LINE_ONE}\n${GUIDANCE_LINE_TWO}  `)
  await expect(page).toHaveURL(new RegExp(`/messages\\?campaign=${campaignId}$`))

  // 22. Observe the real creation request and hold it on a barrier. The
  //     response is produced by the backend, never by this spec.
  let releaseRequest
  const held = new Promise((resolve) => (releaseRequest = resolve))
  let postCount = 0
  let payload = null
  await page.route('**/message-runs**', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    postCount += 1
    payload = route.request().postDataJSON()
    await held
    await route.continue()
  })

  // 17. Nothing has been created yet.
  expect(postCount).toBe(0)

  // 18–21. The brief reads back the active form, and claims nothing it cannot.
  const review = page.getByRole('region', { name: 'Review the brief' })
  await expect(review.getByText(TITLE)).toBeVisible()
  await expect(review.getByText(new RegExp(SEGMENT_A))).toBeVisible()
  await expect(review.getByText(new RegExp(SEGMENT_B))).toBeVisible()
  await expect(review.getByText('FAQ answer')).toBeVisible()
  await expect(review.getByText('Invite feedback')).toBeVisible()
  await expect(review.getByText('2 per segment · 4 in total')).toBeVisible()
  await expect(review.getByText(new RegExp(GUIDANCE_LINE_ONE))).toBeVisible()
  await expect(review.getByText(/fictional synthetic/)).toBeVisible()
  await expect(review.getByText(/Nothing is sent, published, or delivered to anyone/)).toBeVisible()
  // The page must make no affirmative claim of sending, publication, approval,
  // delivery or factual correctness. The disclaimer is removed first, because
  // it *denies* exactly those words and would otherwise match its own denial.
  const visibleText = (await page.locator('body').innerText()).replace(
    /Nothing is sent, published, or delivered to anyone[^.]*\./g,
    '',
  )
  for (const claim of [
    /\bwill be sent\b/i,
    /\bhas been sent\b/i,
    /\bwill be published\b/i,
    /\bwas published\b/i,
    /\bdelivered to\b/i,
    /\bapproved\b/i,
    /\bfact-checked\b/i,
    /\bverified as accurate\b/i,
    /\bguaranteed\b/i,
  ]) {
    expect(visibleText).not.toMatch(claim)
  }

  await instrumentNavigation(page)

  // 25. Activate exactly once.
  const generate = page.getByRole('button', { name: /Generate and evaluate/ })
  await generate.click()

  // 26–29. While the real request is held: an accurate busy state, and no
  //        second request from any further activation.
  const pending = page.getByRole('button', { name: /Running the bounded workflow/ })
  await expect(pending).toBeVisible()
  await expect(pending).toBeDisabled()
  await expect(pending).toHaveAttribute('aria-busy', 'true')
  const status = page.getByRole('status').filter({ hasText: /no live stage updates/i })
  await expect(status).toBeVisible()
  await expect(status).toHaveAttribute('aria-live', 'polite')

  await pending.click({ force: true }).catch(() => {})
  await pending.press('Enter').catch(() => {})
  await pending.press('Space').catch(() => {})
  expect(postCount).toBe(1)

  // 30–34. The payload the browser actually sent.
  expect(Object.keys(payload).sort()).toEqual([
    'channel',
    'guidance',
    'objective',
    'segment_ids',
    'variants_per_segment',
  ])
  expect(payload.channel).toBe('faq_answer')
  expect(payload.objective).toBe('invite_feedback')
  expect(payload.variants_per_segment).toBe(2)
  expect(payload.segment_ids).toHaveLength(2)
  expect(new Set(payload.segment_ids).size).toBe(2)
  // Stripped at the ends, internal line break preserved.
  expect(payload.guidance).toBe(`${GUIDANCE_LINE_ONE}\n${GUIDANCE_LINE_TWO}`)
  // No campaign content was copied into the request.
  expect(JSON.stringify(payload)).not.toContain(TITLE)
  expect(JSON.stringify(payload)).not.toContain('Riverside (fictional municipality)')

  const campaignDetail = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaignId}`)
  ).json()
  const realSegmentIds = campaignDetail.segments.map((segment) => segment.id)
  expect(payload.segment_ids.every((id) => realSegmentIds.includes(id))).toBe(true)

  // 35–36. Release to the real backend and read its real status.
  const responsePromise = page.waitForResponse(
    (response) => response.request().method() === 'POST' && /message-runs/.test(response.url()),
  )
  releaseRequest()
  const response = await responsePromise
  expect(response.status()).toBe(201)
  const createdRun = await response.json()

  // 37–39. Exactly one navigation, to the returned id, and the existing Run
  //        Detail page is readable there. It is not modified by this phase.
  await expect(page).toHaveURL(new RegExp(`/messages/runs/${createdRun.id}$`))
  const navigations = await page.evaluate(() => window.__navigations ?? [])
  expect(navigations.filter((url) => url.includes('/messages/runs/'))).toEqual([
    `/messages/runs/${createdRun.id}`,
  ])
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible()
  await expect(page.getByText('Succeeded')).toBeVisible()

  // 41–45. Back to the studio: still scoped, and the new run is in history.
  await page.goto(`/messages?campaign=${campaignId}`)
  await expect(page.getByLabel('Select a campaign')).toHaveValue(campaignId)
  const runsApi = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaignId}/message-runs?limit=10`)
  ).json()
  expect(runsApi.items[0].id).toBe(createdRun.id)

  const historyLinks = page.locator('ol li h3 a')
  await expect(historyLinks).toHaveCount(runsApi.items.length)
  expect(await historyLinks.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')))).toEqual(
    runsApi.items.map((item) => `/messages/runs/${item.id}`),
  )
  const firstTime = page.locator('ol li time').first()
  await expect(firstTime).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/)
  await expect(firstTime).not.toHaveText(/ago/i)

  // 46–47. Scope and history survive a reload.
  await page.reload()
  await expect(page.getByLabel('Select a campaign')).toHaveValue(campaignId)
  expect(
    await page.locator('ol li h3 a').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href'))),
  ).toEqual(runsApi.items.map((item) => `/messages/runs/${item.id}`))

  // 48–51. Switching campaigns drops the previous campaign's selection, and no
  //        stale id can survive into a later payload.
  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel('Select a campaign').selectOption(otherId)
  await expect(page).toHaveURL(new RegExp(`/messages\\?campaign=${otherId}$`))
  await expect(page.getByLabel(new RegExp(OTHER_SEGMENT))).not.toBeChecked()
  await expect(page.getByLabel(new RegExp(SEGMENT_A))).toHaveCount(0)
  await expect(page.getByText('0 variants')).toBeVisible()
  // The studio now offers only the other campaign's own segment.
  const checkboxes = page.getByRole('group', { name: /Audience segments/ }).getByRole('checkbox')
  await expect(checkboxes).toHaveCount(1)

  // 52–57. The same workflow through the one shared mobile navigation source.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/campaigns')
  await page.getByRole('button', { name: /open navigation menu/i }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('link', { name: 'Messages' })).toHaveCount(1)
  await drawer.getByRole('link', { name: 'Messages' }).click()
  await expect(page.getByRole('heading', { name: 'Message Studio', level: 1 })).toBeVisible()
  await page.getByLabel('Select a campaign').selectOption(campaignId)
  await expect(page.getByLabel(new RegExp(SEGMENT_A))).toBeVisible()
  await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)

  // 63–65. Delete both disposable campaigns through the UI; runs cascade away.
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const title of [TITLE, OTHER_TITLE]) {
    await page.goto('/campaigns')
    await page.getByRole('link', { name: title }).click()
    await page.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()
  }

  const remaining = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=100`)
  ).json()
  expect(remaining.items.some((c) => /^(P5B|MSG|E2E|ACT)-/.test(c.title))).toBe(false)
  expect((await request.get(`${API_BASE_URL}/api/v1/message-runs/${createdRun.id}`)).status()).toBe(
    404,
  )

  // Browser audit for the whole workflow.
  expect(seen.consoleErrors).toEqual([])
  expect(seen.reactWarnings).toEqual([])
  expect(seen.pageErrors).toEqual([])
  expect(seen.external).toEqual([])
})

test('sends no guidance property at all when the field is left blank', async ({ page, request }) => {
  const campaignId = await createCampaign(
    page,
    TITLE,
    'Prove a blank guidance field is omitted rather than sent empty.',
  )
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')

  await page.goto(`/messages?campaign=${campaignId}`)
  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel('Variants per segment').selectOption('1')

  let payload = null
  let postCount = 0
  await page.route('**/message-runs**', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    postCount += 1
    payload = route.request().postDataJSON()
    await route.continue()
  })

  const responsePromise = page.waitForResponse(
    (response) => response.request().method() === 'POST' && /message-runs/.test(response.url()),
  )
  await page.getByRole('button', { name: /Generate and evaluate/ }).click()
  const response = await responsePromise
  expect(response.status()).toBe(201)

  expect(postCount).toBe(1)
  expect(payload).not.toHaveProperty('guidance')
  expect(Object.keys(payload).sort()).toEqual([
    'channel',
    'objective',
    'segment_ids',
    'variants_per_segment',
  ])
  expect(payload.segment_ids).toHaveLength(1)
  expect(payload.variants_per_segment).toBe(1)

  await expect(page).toHaveURL(/\/messages\/runs\/[0-9a-f-]{36}$/)

  // Cleanup through the UI's own flow.
  await page.goto('/campaigns')
  await page.getByRole('link', { name: TITLE }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()

  const remaining = await (await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=100`)).json()
  expect(remaining.items.some((c) => c.title === TITLE)).toBe(false)
})

test('refuses a zero-segment submission without issuing any request, from the keyboard', async ({
  page,
  request,
}) => {
  const seen = watch(page)
  const campaignId = await createCampaign(
    page,
    TITLE,
    'Prove zero-segment validation makes no creation request.',
  )
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')
  await addSegment(page, SEGMENT_B, 'Synthetic perspective: helps coordinate safe walking routes.')

  await page.goto(`/messages?campaign=${campaignId}`)

  let postCount = 0
  await page.route('**/message-runs**', async (route) => {
    if (route.request().method() === 'POST') postCount += 1
    await route.continue()
  })

  // Keyboard-reachable and keyboard-activated with nothing selected.
  const generate = page.getByRole('button', { name: /Generate and evaluate/ })
  await generate.focus()
  await expect(generate).toBeFocused()
  await expect(generate).toBeEnabled()
  await page.keyboard.press('Enter')

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Select at least one audience segment before generating drafts.')
  const group = page.getByRole('group', { name: /Audience segments/ })
  const describedBy = await group.getAttribute('aria-describedby')
  expect(describedBy).toContain(await alert.getAttribute('id'))
  await expect(page.getByLabel(new RegExp(SEGMENT_A))).toBeFocused()
  expect(postCount).toBe(0)
  await expect(page).toHaveURL(new RegExp(`/messages\\?campaign=${campaignId}$`))

  // Space toggles the focused checkbox; the message clears.
  await page.keyboard.press('Space')
  await expect(page.getByLabel(new RegExp(SEGMENT_A))).toBeChecked()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(postCount).toBe(0)

  expect(seen.consoleErrors).toEqual([])
  expect(seen.reactWarnings).toEqual([])
  expect(seen.pageErrors).toEqual([])

  await page.goto('/campaigns')
  await page.getByRole('link', { name: TITLE }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()

  const remaining = await (await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=100`)).json()
  expect(remaining.items.some((c) => c.title === TITLE)).toBe(false)
})

test('keeps the maximum of three enforced and reversible from the keyboard', async ({
  page,
  request,
}) => {
  const campaignId = await createCampaign(page, TITLE, 'Prove the three-segment cap from the keyboard.')
  for (const [name, perspective] of [
    [SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.'],
    [SEGMENT_B, 'Synthetic perspective: helps coordinate safe walking routes.'],
    [`P5B-${RUN} Evening Shift Workers`, 'Synthetic perspective: travels the corridor after dark.'],
    [`P5B-${RUN} Local Business Owners`, 'Synthetic perspective: relies on foot traffic locally.'],
  ]) {
    await addSegment(page, name, perspective)
  }

  await page.goto(`/messages?campaign=${campaignId}`)
  const fourth = page.getByLabel(new RegExp(`P5B-${RUN} Local Business Owners`))

  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel(new RegExp(SEGMENT_B)).check()
  await page.getByLabel(new RegExp(`P5B-${RUN} Evening Shift Workers`)).check()

  await expect(page.getByText('(3/3 selected)')).toBeVisible()
  await expect(fourth).toBeDisabled()
  await expect(page.getByText(/The maximum of 3 is selected/)).toBeVisible()

  // Only additional choices are disabled; the three selected stay operable.
  for (const name of [SEGMENT_A, SEGMENT_B, `P5B-${RUN} Evening Shift Workers`]) {
    await expect(page.getByLabel(new RegExp(name))).toBeEnabled()
  }

  // Removing one re-enables the rest, from the keyboard.
  const third = page.getByLabel(new RegExp(`P5B-${RUN} Evening Shift Workers`))
  await third.focus()
  await page.keyboard.press('Space')
  await expect(third).not.toBeChecked()
  await expect(fourth).toBeEnabled()

  await page.goto('/campaigns')
  await page.getByRole('link', { name: TITLE }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()

  const remaining = await (await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=100`)).json()
  expect(remaining.items.some((c) => c.title === TITLE)).toBe(false)
})
