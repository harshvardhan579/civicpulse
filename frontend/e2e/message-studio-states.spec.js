import { expect, test } from '@playwright/test'

import {
  CAMPAIGN,
  CONFIG_UNCONFIGURED,
  EMPTY_CAMPAIGNS,
  FAILURE_BODY,
  NO_RUNS,
  ORDERED_RUNS,
  countMutations,
  installStudioReads,
  json,
  run,
  watchBrowser as watch,
} from './support/messageStudioFixtures.js'

/**
 * Message Studio state coverage using **controlled route fixtures**.
 *
 * These are not live-backend verification. Every response here is served by
 * the test, deliberately, because each state is one the real fake-provider
 * backend cannot be held in reliably: a request that never resolves, a
 * campaign list that is empty, a provider that is not configured, a 503, or
 * the read-only showcase, which does not exist in the development database.
 *
 * The live counterparts live in `message-studio-acceptance.spec.js` (real
 * generation, payload, redirect, history, campaign scope) and in the
 * public-demo suite (real server-side showcase mutation refusal). Nothing in
 * this file should be read as evidence about the real backend.
 *
 * No record is created, so there is nothing to clean up.
 */

test.describe('controlled fixtures — loading and empty states', () => {
  test('shows a campaign loading state while the brief is in flight', async ({ page }) => {
    await installStudioReads(page, { never: ['campaign'] })
    await page.goto('/messages?campaign=fx-1')

    await expect(page.getByText('Loading campaign brief…')).toBeVisible()
    await expect(page.getByRole('group', { name: /Audience segments/ })).toHaveCount(0)
  })

  test('shows a run-history loading state while history is in flight', async ({ page }) => {
    await installStudioReads(page, { never: ['runs'] })
    await page.goto('/messages?campaign=fx-1')

    await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible()
    await expect(page.getByText('Loading run history…')).toBeVisible()
  })

  test('offers only the supported campaign-creation route when there are no campaigns', async ({
    page,
  }) => {
    await installStudioReads(page, { campaigns: EMPTY_CAMPAIGNS })
    await page.goto('/messages')

    await expect(page.getByText(/There are no campaigns yet/)).toBeVisible()
    const link = page.getByRole('link', { name: /create a fictional campaign/ })
    await expect(link).toHaveAttribute('href', '/campaigns/new')
    await expect(page.getByLabel('Select a campaign')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toHaveCount(0)

    // The route it points at is the app's real one, not an invented CTA.
    await link.click()
    await expect(page.getByRole('heading', { name: 'New campaign', level: 1 })).toBeVisible()
  })

  test('explains that a campaign needs a segment, without fabricating one', async ({ page }) => {
    await installStudioReads(page, { runs: NO_RUNS })
    await page.goto('/messages?campaign=fx-2')

    await expect(page.getByText(/This campaign has no audience segments yet/)).toBeVisible()
    await expect(page.getByRole('link', { name: /add at least one segment/ })).toHaveAttribute(
      'href',
      '/campaigns/fx-2',
    )
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toHaveCount(0)
    await expect(page.getByLabel('Channel')).toHaveCount(0)
    // History stays readable.
    await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible()
  })

  test('renders history in the API order, with truthful labels and absolute times', async ({
    page,
  }) => {
    await installStudioReads(page, { runs: ORDERED_RUNS })
    await page.goto('/messages?campaign=fx-1')

    // Rendered order is exactly the response order — nothing is re-sorted.
    const links = page.locator('ol li h3 a')
    await expect(links).toHaveCount(3)
    expect(await links.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')))).toEqual(
      ORDERED_RUNS.items.map((item) => `/messages/runs/${item.id}`),
    )

    await expect(page.getByText('Succeeded')).toBeVisible()
    await expect(page.getByText('Partial')).toBeVisible()
    await expect(page.getByText('Failed')).toBeVisible()
    // Nothing claims a human decision the summary endpoint cannot know about.
    await expect(page.getByText(/approved/i)).toHaveCount(0)
    await expect(page.getByText(/overwrit/i)).toHaveCount(0)
    await expect(page.getByText('Retry attempt')).toHaveAttribute(
      'title',
      /earlier run is kept/,
    )

    // Absolute timestamps carrying the original API value.
    const times = page.locator('ol li time')
    await expect(times).toHaveCount(3)
    expect(await times.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('datetime')))).toEqual(
      ORDERED_RUNS.items.map((item) => item.started_at),
    )
    for (const text of await times.allInnerTexts()) {
      expect(text).not.toMatch(/ago/i)
      expect(text).toMatch(/2026/)
    }

    // One interactive element per row, and no delete control anywhere.
    const perRow = await page
      .locator('ol li')
      .evaluateAll((rows) => rows.map((row) => row.querySelectorAll('a, button').length))
    expect(perRow).toEqual([1, 1, 1])
    await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0)
  })

  test('uses restrained ledger copy for an empty run history', async ({ page }) => {
    await installStudioReads(page, { runs: NO_RUNS })
    await page.goto('/messages?campaign=fx-1')

    await expect(page.getByText('No runs recorded for this campaign yet.')).toBeVisible()
    await expect(page.locator('ol li')).toHaveCount(0)
  })
})

test.describe('controlled fixtures — generation states', () => {
  test('holds an accurate busy state and refuses a second request while pending', async ({
    page,
  }) => {
    const seen = watch(page)
    await installStudioReads(page)

    let release
    const held = new Promise((resolve) => (release = resolve))
    let posts = 0
    await page.route('**/message-runs**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts += 1
      await held
      await json(route, run({ id: 'fx-run-new' }), 201)
    })

    await page.goto('/messages?campaign=fx-1')
    await page.getByLabel(/Daily Transit Riders/).check()
    await page.getByRole('button', { name: /Generate and evaluate/ }).click()

    const pending = page.getByRole('button', { name: /Running the bounded workflow/ })
    await expect(pending).toBeVisible()
    await expect(pending).toBeDisabled()
    await expect(pending).toHaveAttribute('aria-busy', 'true')

    const status = page.getByRole('status').filter({ hasText: /no live stage updates/i })
    await expect(status).toBeVisible()
    await expect(status).toHaveAttribute('aria-live', 'polite')
    // No invented progress.
    await expect(status).not.toContainText('%')

    // Focus is not trapped while pending: Tab still moves off the action.
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BUTTON')

    await pending.click({ force: true }).catch(() => {})
    await pending.press('Enter').catch(() => {})
    expect(posts).toBe(1)

    release()
    await expect(page).toHaveURL(/\/messages\/runs\/fx-run-new$/)
    expect(posts).toBe(1)
    expect(seen.reactWarnings).toEqual([])
    expect(seen.pageErrors).toEqual([])
  })

  test('keeps every entered value after a failure and retries only when asked', async ({ page }) => {
    const seen = watch(page)
    await installStudioReads(page)

    let posts = 0
    await page.route('**/message-runs**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts += 1
      if (posts === 1) return json(route, FAILURE_BODY, 503)
      return json(route, run({ id: 'fx-run-second' }), 201)
    })

    await page.goto('/messages?campaign=fx-1')
    await page.getByLabel(/Daily Transit Riders/).check()
    await page.getByLabel(/School-Route Safety Partners/).check()
    await page.getByLabel('Channel').selectOption('flyer_blurb')
    await page.getByLabel('Message objective').selectOption('answer_common_question')
    await page.getByLabel('Variants per segment').selectOption('1')
    await page.getByLabel(/Creative guidance/).fill('Keep it plain and practical.')

    await page.getByRole('button', { name: /Generate and evaluate/ }).click()

    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('The AI provider did not respond in time.')
    // No raw provider text, key, header or stack reaches the screen.
    const alertText = await alert.innerText()
    expect(alertText).not.toMatch(/sk-|Authorization|Traceback|openai|httpx/i)

    // Every supported value survived.
    await expect(page.getByLabel(/Daily Transit Riders/)).toBeChecked()
    await expect(page.getByLabel(/School-Route Safety Partners/)).toBeChecked()
    await expect(page.getByLabel('Channel')).toHaveValue('flyer_blurb')
    await expect(page.getByLabel('Message objective')).toHaveValue('answer_common_question')
    await expect(page.getByLabel('Variants per segment')).toHaveValue('1')
    await expect(page.getByLabel(/Creative guidance/)).toHaveValue('Keep it plain and practical.')
    await expect(page).toHaveURL(/\/messages\?campaign=fx-1$/)

    // No automatic retry: the count stays at one until a person acts.
    await page.waitForTimeout(0)
    expect(posts).toBe(1)
    await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toBeEnabled()

    // One explicit attempt issues exactly one new request.
    await page.getByRole('button', { name: /Generate and evaluate/ }).click()
    await expect(page).toHaveURL(/\/messages\/runs\/fx-run-second$/)
    expect(posts).toBe(2)
    expect(seen.reactWarnings).toEqual([])
    expect(seen.pageErrors).toEqual([])
  })
})

test.describe('controlled fixtures — read-only and unconfigured', () => {
  test('explains an unconfigured provider, keeps history, and sends no mutation', async ({
    page,
  }) => {
    const mutations = countMutations(page)
    await installStudioReads(page, { config: CONFIG_UNCONFIGURED })
    await page.goto('/messages?campaign=fx-1')

    await expect(page.getByText('AI provider not configured')).toBeVisible()
    await expect(page.getByText(/The AI provider is not configured\./)).toBeVisible()
    await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toHaveCount(0)

    // History is still fully readable.
    await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible()
    await expect(page.locator('ol li h3 a')).toHaveCount(1)

    // No provider-call bound is asserted from a local default.
    expect(mutations).toEqual([])
  })

  test('presents the protected showcase as readable and unstartable', async ({ page }) => {
    const mutations = countMutations(page)
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-3')

    await expect(page.getByText(/Generating messages is unavailable/)).toBeVisible()
    await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toHaveCount(0)
    await expect(page.getByRole('group', { name: /Audience segments/ })).toHaveCount(0)
    await expect(page.getByLabel('Channel')).toHaveCount(0)

    // The brief and its history stay readable.
    await expect(page.getByText(CAMPAIGN.objective)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible()
    await expect(page.locator('ol li h3 a')).toHaveCount(1)

    expect(mutations).toEqual([])
  })

  test('drops the previous campaign selection when the campaign changes', async ({ page }) => {
    const seen = watch(page)
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')

    await page.getByLabel(/Daily Transit Riders/).check()
    await page.getByLabel(/Creative guidance/).fill('Lead with the timeline.')
    await expect(page.getByText('2 variants')).toBeVisible()

    await page.getByLabel('Select a campaign').selectOption('fx-2')
    await expect(page).toHaveURL(/\/messages\?campaign=fx-2$/)
    await expect(page.getByLabel(/Daily Transit Riders/)).toHaveCount(0)
    await expect(page.getByText(/This campaign has no audience segments yet/)).toBeVisible()

    // Back again: the previous campaign's boxes are clear, not remembered.
    await page.getByLabel('Select a campaign').selectOption('fx-1')
    await expect(page.getByLabel(/Daily Transit Riders/)).not.toBeChecked()
    await expect(page.getByText('0 variants')).toBeVisible()
    // Instructions that reference no campaign are kept.
    await expect(page.getByLabel(/Creative guidance/)).toHaveValue('Lead with the timeline.')

    expect(seen.reactWarnings).toEqual([])
    expect(seen.pageErrors).toEqual([])
    expect(seen.consoleErrors).toEqual([])
  })
})
