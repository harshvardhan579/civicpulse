import { expect, test } from '@playwright/test'

import { createPartialRun } from './support/messageRunFixtures.js'

/**
 * Message Run Detail Phase 6 acceptance, against the live Docker stack with
 * `LLM_PROVIDER=fake` and `SURVEY_ANALYZER_PROVIDER=fake`.
 *
 * **The review and retry paths are real.** The real frontend talks to the real
 * API and the real database. Review PATCHes and the retry POST are observed
 * and, where the pending state must be inspected, briefly *held* on a promise
 * barrier — then continued to the backend. No success response is ever
 * fulfilled or replaced by this spec, so a 200 or 201 asserted here is one the
 * backend actually produced.
 *
 * The one fixture is the retry *parent*: a healthy fake provider cannot
 * produce a failed or partial run, so `createPartialRun` builds one through
 * the production service with the repository's own test double. See
 * `support/messageRunFixtures.js`. The retry itself is not faked.
 *
 * Test-data safety: everything hangs off a `P6B ` campaign removed through the
 * UI's own delete flow, which cascades runs, variants and retry children.
 * `afterEach` is a net for a run that fails earlier and matches by exact title.
 */

const API = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN = Date.now().toString(36)
const TITLE = `P6B Message Run Acceptance ${RUN}`
const SEGMENT_A = `P6B ${RUN} Weekday Morning Corridor Commuters and Transit Riders`
const SEGMENT_B = `P6B ${RUN} Neighbourhood Volunteer Coordinators and Route Stewards`

const EDIT_LINE_ONE = 'A human rewrote this candidate to be plainer and entirely synthetic.'
const EDIT_LINE_TWO = 'It carries no figure that is absent from the stored fictional brief.'
const EDITED_TEXT = `${EDIT_LINE_ONE}\n${EDIT_LINE_TWO}`

function watch(page) {
  const seen = { consoleErrors: [], reactWarnings: [], pageErrors: [], external: [] }
  page.on('console', (message) => {
    const text = message.text()
    if (message.type() === 'error') seen.consoleErrors.push(text)
    if (message.type() === 'warning' && /React|Warning:|validateDOMNesting|key prop/i.test(text)) {
      seen.reactWarnings.push(text)
    }
  })
  page.on('pageerror', (error) => seen.pageErrors.push(String(error)))
  page.on('request', (request) => {
    const host = new URL(request.url()).host
    if (host !== 'localhost:5173' && host !== 'localhost:8000') seen.external.push(request.url())
  })
  return seen
}

/** Count and capture every review PATCH and retry POST the browser sends. */
function recordMutations(page) {
  const record = { patches: [], retries: [] }
  page.on('request', (request) => {
    const url = request.url()
    if (request.method() === 'PATCH' && /\/variants\//.test(url)) {
      record.patches.push({ url, body: request.postDataJSON(), headers: request.headers() })
    }
    if (request.method() === 'POST' && /\/retry$/.test(url)) {
      record.retries.push({ url, body: request.postData() })
    }
  })
  return record
}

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

async function createCampaign(page) {
  await page.goto('/campaigns/new')
  await page.getByLabel('Title').fill(TITLE)
  await page.getByLabel('Issue area').fill('Public infrastructure & pedestrian safety')
  await page.getByLabel('Jurisdiction').fill('Riverside (fictional municipality)')
  await page.getByLabel('Objective').fill('Prove the run review record end to end.')
  await page
    .getByLabel('Background')
    .fill('A wholly fictional synthetic scenario created by an automated acceptance run.')
  await page
    .getByLabel('Proposed action')
    .fill('Propose a phased crosswalk upgrade in this fictional municipality.')
  await page.getByRole('button', { name: 'Create campaign' }).click()
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible()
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

async function deleteCampaign(page) {
  await page.goto('/campaigns')
  // Wait for the register to render before locating the row: counting
  // immediately after `goto` raced the list's own fetch and silently found
  // nothing, which made cleanup look like it had run when it had not.
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()
  const link = page.getByRole('link', { name: TITLE })
  await expect(link).toBeVisible()
  await link.click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()
}

test.afterEach(async ({ request }) => {
  const response = await request.get(
    `${API}/api/v1/campaigns?q=${encodeURIComponent(RUN)}&limit=10`,
  )
  if (!response.ok()) return
  for (const campaign of (await response.json()).items) {
    if (campaign.title === TITLE) {
      await request.delete(`${API}/api/v1/campaigns/${campaign.id}`)
    }
  }
})

test('reviews a real run: approve, reject, edit, and persist every decision', async ({
  page,
  request,
}) => {
  const seen = watch(page)
  const mutations = recordMutations(page)

  const campaignId = await createCampaign(page)
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')
  await addSegment(page, SEGMENT_B, 'Synthetic perspective: helps coordinate safe walking routes.')

  // --- Real generation through Message Studio ------------------------------
  let creations = 0
  await page.route('**/message-runs**', async (route) => {
    if (route.request().method() === 'POST') creations += 1
    await route.continue()
  })

  await page.goto(`/messages?campaign=${campaignId}`)
  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel(new RegExp(SEGMENT_B)).check()
  await page.getByLabel('Variants per segment').selectOption('2')
  await page
    .getByLabel(/Creative guidance/)
    .fill('Keep it plain and practical; lead with the fictional timeline.')

  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /message-runs/.test(r.url()),
  )
  await page.getByRole('button', { name: /Generate and evaluate/ }).click()
  const createResponse = await created
  expect(createResponse.status()).toBe(201)
  const run = await createResponse.json()
  expect(creations).toBe(1)
  await expect(page).toHaveURL(new RegExp(`/messages/runs/${run.id}$`))

  // --- Four persisted variants in the API's own order ----------------------
  const detail = await (await request.get(`${API}/api/v1/message-runs/${run.id}`)).json()
  expect(detail.variants).toHaveLength(4)
  const apiOrder = detail.variants.map((v) => `${v.segment_name_snapshot}#${v.variant_index}`)
  const renderedOrder = await page.evaluate(() =>
    [...document.querySelectorAll('section[aria-label] article')].map((article) => {
      const segment = article.closest('section[aria-label]').getAttribute('aria-label')
      return `${segment}#${article.querySelector('h4').textContent.replace('Variant ', '')}`
    }),
  )
  expect(renderedOrder).toEqual(apiOrder)

  const ids = detail.variants.map((v) => v.id)
  console.log(`P6B run=${run.id} campaign=${campaignId} variants=${ids.join(',')}`)

  // --- Variant 1: approve --------------------------------------------------
  const first = page.locator('article').nth(0)
  await first.getByRole('button', { name: 'Approve' }).click()
  await expect(first.getByText('You marked this approved')).toBeVisible()
  expect(mutations.patches).toHaveLength(1)
  expect(mutations.patches[0].body).toEqual({ action: 'approve' })
  expect(mutations.patches[0].url).toBe(
    `${API}/api/v1/message-runs/${run.id}/variants/${ids[0]}`,
  )

  await page.reload()
  await expect(page.locator('article').nth(0).getByText('You marked this approved')).toBeVisible()
  expect(mutations.patches).toHaveLength(1)

  // --- Variant 2: reject ---------------------------------------------------
  const second = page.locator('article').nth(1)
  await second.getByRole('button', { name: 'Reject' }).click()
  await expect(second.getByText('You marked this rejected')).toBeVisible()
  expect(mutations.patches).toHaveLength(2)
  expect(mutations.patches[1].body).toEqual({ action: 'reject' })
  expect(Object.keys(mutations.patches[1].body)).toEqual(['action'])

  await page.reload()
  await expect(page.locator('article').nth(1).getByText('You marked this rejected')).toBeVisible()
  expect(mutations.patches).toHaveLength(2)

  // --- Variant 3: edit -----------------------------------------------------
  const third = page.locator('article').nth(2)
  const originalThird = detail.variants[2].original_text
  const finalThird = detail.variants[2].final_text

  await third.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog')
  const textarea = dialog.getByLabel('Message text')
  // The authoritative final text is what the editor opens on.
  expect(await textarea.inputValue()).toBe(finalThird)

  await textarea.fill('')
  await textarea.focus()
  await page.keyboard.type(EDIT_LINE_ONE)
  await page.keyboard.press('Enter')
  await page.keyboard.type(EDIT_LINE_TWO)
  // Enter inside the multiline field adds a break; it never submits.
  expect(await textarea.inputValue()).toBe(EDITED_TEXT)
  await expect(dialog).toBeVisible()
  expect(mutations.patches).toHaveLength(2)

  await dialog.getByRole('button', { name: 'Save edit' }).click()
  await expect(dialog).toBeHidden()

  expect(mutations.patches).toHaveLength(3)
  expect(Object.keys(mutations.patches[2].body).sort()).toEqual(['action', 'human_edited_text'])
  expect(mutations.patches[2].body.action).toBe('edit')
  expect(mutations.patches[2].body.human_edited_text).toBe(EDITED_TEXT)
  // Nothing else from the record leaked into the request.
  const editBody = JSON.stringify(mutations.patches[2].body)
  expect(editBody).not.toContain(TITLE)
  expect(editBody).not.toContain('critique')
  expect(editBody).not.toContain('claim')
  expect(editBody).not.toContain(originalThird)

  // The returned server state is authoritative: edited text wins, review resets.
  const editedCard = page.locator('article').nth(2)
  await expect(editedCard.getByText('Human edited')).toBeVisible()
  await expect(editedCard.getByText('Awaiting your decision')).toBeVisible()
  await expect(editedCard.getByText(EDIT_LINE_ONE).first()).toBeVisible()

  // The AI stages underneath survived the edit.
  await editedCard.getByText('Generation and revision trace').click()
  await expect(editedCard.getByRole('heading', { name: 'Original AI draft' })).toBeVisible()
  await expect(editedCard.getByRole('heading', { name: 'Your edited text' })).toBeVisible()
  await expect(editedCard.getByText(originalThird)).toBeVisible()

  await page.reload()
  await expect(page.locator('article').nth(2).getByText('Human edited')).toBeVisible()
  await expect(page.locator('article').nth(2).getByText(EDIT_LINE_ONE).first()).toBeVisible()
  expect(mutations.patches).toHaveLength(3)

  // One explicit subsequent action approves the edited variant.
  await page.locator('article').nth(2).getByRole('button', { name: 'Approve' }).click()
  await expect(page.locator('article').nth(2).getByText('You marked this approved')).toBeVisible()
  expect(mutations.patches).toHaveLength(4)
  expect(mutations.patches[3].body).toEqual({ action: 'approve' })

  await page.reload()
  const settled = page.locator('article').nth(2)
  await expect(settled.getByText('You marked this approved')).toBeVisible()
  await expect(settled.getByText(EDIT_LINE_ONE).first()).toBeVisible()

  // --- Variant 4 stays awaiting review, so states are mixed ----------------
  await expect(page.locator('article').nth(3).getByText('Awaiting your decision')).toBeVisible()
  await expect(page.getByText('1 of 4 awaiting')).toBeVisible()

  // Review never touched the AI record.
  const after = await (await request.get(`${API}/api/v1/message-runs/${run.id}`)).json()
  expect(after.variants.map((v) => v.critique)).toEqual(detail.variants.map((v) => v.critique))
  expect(after.variants.map((v) => v.original_claim_scan)).toEqual(
    detail.variants.map((v) => v.original_claim_scan),
  )
  expect(after.variants[2].original_text).toBe(originalThird)
  expect(after.variants[2].human_edited_text).toBe(EDITED_TEXT)
  expect(after.variants[2].final_text).toBe(EDITED_TEXT)

  // Exactly four mutations for four explicit actions; no polling, no retry.
  expect(mutations.patches).toHaveLength(4)
  expect(mutations.retries).toHaveLength(0)

  expect(seen.consoleErrors).toEqual([])
  expect(seen.reactWarnings).toEqual([])
  expect(seen.pageErrors).toEqual([])
  expect(seen.external).toEqual([])

  await deleteCampaign(page)
})

test('refuses a duplicate review while the real PATCH is in flight', async ({ page }) => {
  const mutations = recordMutations(page)

  const campaignId = await createCampaign(page)
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')

  await page.goto(`/messages?campaign=${campaignId}`)
  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel('Variants per segment').selectOption('1')
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /message-runs/.test(r.url()),
  )
  await page.getByRole('button', { name: /Generate and evaluate/ }).click()
  expect((await created).status()).toBe(201)
  await page.waitForURL(/\/messages\/runs\//)

  // Hold the real PATCH; its response still comes from the backend.
  let release
  const held = new Promise((resolve) => (release = resolve))
  await page.route('**/variants/**', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    await held
    await route.continue()
  })

  const card = page.locator('article').first()
  const approve = card.getByRole('button', { name: 'Approve' })
  await approve.click()

  await expect(approve).toBeDisabled()
  await expect(approve).toHaveAttribute('aria-busy', 'true')
  await expect(card.getByRole('button', { name: 'Reject' })).toBeDisabled()
  await expect(card.getByRole('button', { name: 'Edit' })).toBeDisabled()

  // Duplicate mouse and keyboard activation while pending.
  await approve.click({ force: true }).catch(() => {})
  await approve.press('Enter').catch(() => {})
  await approve.press('Space').catch(() => {})
  await card.getByRole('button', { name: 'Reject' }).click({ force: true }).catch(() => {})
  expect(mutations.patches).toHaveLength(1)

  // Focus is not trapped while pending.
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBeTruthy()

  const settled = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && /\/variants\//.test(r.url()),
  )
  release()
  expect((await settled).status()).toBe(200)

  await expect(card.getByText('You marked this approved')).toBeVisible()
  expect(mutations.patches).toHaveLength(1)

  await page.reload()
  await expect(page.locator('article').first().getByText('You marked this approved')).toBeVisible()
  expect(mutations.patches).toHaveLength(1)

  await deleteCampaign(page)
})

test('retries a real partial run into a separate persisted child', async ({ page, request }) => {
  const seen = watch(page)
  const mutations = recordMutations(page)

  await createCampaign(page)
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')
  await addSegment(page, SEGMENT_B, 'Synthetic perspective: helps coordinate safe walking routes.')

  // The one fixture: a retryable parent, built by the production service with
  // the repository's own failing test double. See support/messageRunFixtures.
  const parent = createPartialRun(TITLE)
  expect(parent.status).toBe('partial')
  expect(parent.variantCount).toBe(4)

  await page.goto(`/messages/runs/${parent.id}`)
  await expect(page.locator('header').getByText('Partial')).toBeVisible()
  await expect(page.getByText(/completed only partially/i)).toBeVisible()
  await expect(page.getByText(/separate new run/)).toBeVisible()
  await expect(page.getByText(/stays exactly as recorded/)).toBeVisible()

  const parentBefore = await (await request.get(`${API}/api/v1/message-runs/${parent.id}`)).json()

  await instrumentNavigation(page)

  // Hold the real retry POST to inspect the pending state, then continue it.
  let release
  const held = new Promise((resolve) => (release = resolve))
  await page.route('**/retry', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await held
    await route.continue()
  })

  const retry = page.getByRole('button', { name: /Retry run/ })
  await retry.focus()
  await expect(retry).toBeFocused()
  await page.keyboard.press('Enter')

  const pending = page.getByRole('button', { name: /Creating the new run/ })
  await expect(pending).toBeVisible()
  await expect(pending).toBeDisabled()
  await expect(pending).toHaveAttribute('aria-busy', 'true')

  await pending.click({ force: true }).catch(() => {})
  await pending.press('Enter').catch(() => {})
  await pending.press('Space').catch(() => {})
  expect(mutations.retries).toHaveLength(1)
  // The contract takes no body.
  expect(mutations.retries[0].body ?? null).toBeNull()
  expect(mutations.retries[0].url).toBe(`${API}/api/v1/message-runs/${parent.id}/retry`)

  const retryResponse = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/retry$/.test(r.url()),
  )
  release()
  const response = await retryResponse
  expect(response.status()).toBe(201)
  const child = await response.json()

  // Exactly one navigation, using only the returned child id.
  await expect(page).toHaveURL(new RegExp(`/messages/runs/${child.id}$`))
  const navigations = await page.evaluate(() => window.__navigations ?? [])
  expect(navigations.filter((u) => u.includes('/messages/runs/'))).toEqual([
    `/messages/runs/${child.id}`,
  ])
  expect(child.id).not.toBe(parent.id)
  expect(mutations.retries).toHaveLength(1)

  // --- The child is persisted and knows its parent -------------------------
  const childStored = await (await request.get(`${API}/api/v1/message-runs/${child.id}`)).json()
  expect(childStored.retry_of_run_id).toBe(parent.id)
  await expect(page.getByText(/This run is a later attempt of/)).toBeVisible()
  const parentLink = page.getByRole('link', { name: 'an earlier run' })
  await expect(parentLink).toHaveAttribute('href', `/messages/runs/${parent.id}`)
  await parentLink.focus()
  await expect(parentLink).toBeFocused()

  await page.reload()
  await expect(page.getByRole('link', { name: 'an earlier run' })).toHaveAttribute(
    'href',
    `/messages/runs/${parent.id}`,
  )

  // --- The parent was not overwritten --------------------------------------
  const parentAfter = await (await request.get(`${API}/api/v1/message-runs/${parent.id}`)).json()
  expect(parentAfter.status).toBe(parentBefore.status)
  expect(parentAfter.error_code).toBe(parentBefore.error_code)
  expect(parentAfter.error_message).toBe(parentBefore.error_message)
  expect(parentAfter.started_at).toBe(parentBefore.started_at)
  expect(parentAfter.finished_at).toBe(parentBefore.finished_at)
  expect(parentAfter.retry_of_run_id).toBeNull()
  expect(parentAfter.variants.map((v) => v.id)).toEqual(parentBefore.variants.map((v) => v.id))
  expect(parentAfter.variants.map((v) => v.original_text)).toEqual(
    parentBefore.variants.map((v) => v.original_text),
  )
  expect(parentAfter.variants.map((v) => v.review_status)).toEqual(
    parentBefore.variants.map((v) => v.review_status),
  )

  await page.goto(`/messages/runs/${parent.id}`)
  await expect(page.locator('header').getByText('Partial')).toBeVisible()
  await expect(page.locator('article')).toHaveCount(4)

  // --- A second direct child is refused ------------------------------------
  const secondAttempt = await request.post(`${API}/api/v1/message-runs/${parent.id}/retry`)
  expect(secondAttempt.status()).toBe(409)
  expect((await secondAttempt.json()).detail).toMatch(/already been retried/i)

  // The refusal changed nothing.
  const parentStill = await (await request.get(`${API}/api/v1/message-runs/${parent.id}`)).json()
  expect(parentStill.status).toBe(parentBefore.status)

  expect(seen.consoleErrors).toEqual([])
  expect(seen.reactWarnings).toEqual([])
  expect(seen.pageErrors).toEqual([])

  await deleteCampaign(page)

  // --- Cleanup removed the whole lineage -----------------------------------
  expect((await request.get(`${API}/api/v1/message-runs/${parent.id}`)).status()).toBe(404)
  expect((await request.get(`${API}/api/v1/message-runs/${child.id}`)).status()).toBe(404)
  const remaining = await (await request.get(`${API}/api/v1/campaigns?limit=100`)).json()
  expect(remaining.items.some((c) => /^(P6B|P6A|P5B|E2E|ACT|RUN)[ -]/.test(c.title))).toBe(false)
})

test('reading a run never mutates it', async ({ page, request }) => {
  await createCampaign(page)
  await addSegment(page, SEGMENT_A, 'Synthetic perspective: travels the corridor on weekday mornings.')
  const parent = createPartialRun(TITLE)

  const before = await (await request.get(`${API}/api/v1/message-runs/${parent.id}`)).json()

  const nonGet = []
  page.on('request', (r) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method())) nonGet.push(`${r.method()} ${r.url()}`)
  })

  await page.goto(`/messages/runs/${parent.id}`)
  await expect(page.locator('header').getByText('Partial')).toBeVisible()
  await page.getByText('Technical provenance').click()
  await page.locator('article').first().getByText('AI critique').click()
  await page.locator('article').first().getByText('Generation and revision trace').click()
  await page.reload()
  await expect(page.locator('header').getByText('Partial')).toBeVisible()

  expect(nonGet).toEqual([])
  const after = await (await request.get(`${API}/api/v1/message-runs/${parent.id}`)).json()
  expect(after.status).toBe(before.status)
  expect(after.updated_at).toBe(before.updated_at)
  expect(after.finished_at).toBe(before.finished_at)
  expect(after.variants.map((v) => v.updated_at)).toEqual(before.variants.map((v) => v.updated_at))

  await deleteCampaign(page)
})
