import { expect, test } from '@playwright/test'

import {
  CONFLICT_BODY,
  LONG_CAMPAIGN_TITLE,
  LONG_SEGMENT_NAME,
  LONG_TEXT,
  ORIGINAL_TEXT,
  REVISED_TEXT,
  REVISED_VARIANT,
  RETRY_CONFLICT_BODY,
  SHOWCASE_CAMPAIGN,
  countMutations,
  installRun,
  json,
  run,
  variant,
  watchBrowser,
} from './support/messageRunDetailFixtures.js'

/**
 * Message Run Detail state coverage using **controlled route fixtures**.
 *
 * These are not live-backend verification. Every response here is served by
 * the test, because each state is one the real fake-provider backend cannot be
 * held in on demand: a request that never resolves, a 404, a 500, a run frozen
 * mid-flight, a stale run, an injected 409, or the read-only showcase, which
 * does not exist in the development database.
 *
 * The live counterparts are in `message-run-acceptance.spec.js` (real approve,
 * reject, edit, retry, lineage, persistence) and in the public-demo suite
 * (real server-side protection). Nothing here should be read as evidence about
 * the real backend.
 *
 * Injected failures are named explicitly in each test, so a 404/500/409 seen
 * in this file is deliberate and never an unexplained request failure.
 *
 * No record is created, so there is nothing to clean up.
 */

const ROUTE = '/messages/runs/fx-run'

test.describe('read states', () => {
  test('shows a loading state while the run is in flight', async ({ page }) => {
    await installRun(page, { never: ['run'] })
    await page.goto(ROUTE)
    await expect(page.getByText('Loading run trace…')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0)
  })

  test('reports a missing run safely — injected 404', async ({ page }) => {
    await installRun(page, { body: { detail: 'Message run not found.' }, status: 404 })
    await page.goto(ROUTE)

    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Message run not found.')
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    expect(await alert.innerText()).not.toMatch(/Traceback|sk-|Authorization|httpx/i)
  })

  test('reports a general read failure safely — injected 500', async ({ page }) => {
    await installRun(page, { body: { detail: 'Something went wrong.' }, status: 500 })
    await page.goto(ROUTE)

    await expect(page.getByRole('alert')).toBeVisible()
    expect(await page.getByRole('alert').innerText()).not.toMatch(/Traceback|stack|sk-/i)
  })

  test('shows a running run with nothing recorded and no fabricated progress', async ({ page }) => {
    const mutations = countMutations(page)
    await installRun(page, {
      body: run({ status: 'running', finished_at: null, variants: [], variant_count: 0 }),
    })
    await page.goto(ROUTE)

    await expect(page.locator('header').getByText('Running')).toBeVisible()
    await expect(page.getByText('Not finished')).toBeVisible()
    const trace = page.getByText('Bounded AI workflow').locator('..')
    await expect(trace.getByText('Complete')).toHaveCount(0)
    await expect(page.getByText('%')).toHaveCount(0)
    expect(mutations).toEqual([])
  })

  test('keeps Running and Stopped reporting distinct on a stale run', async ({ page }) => {
    const mutations = countMutations(page)
    await installRun(page, {
      body: run({
        status: 'running',
        is_stale: true,
        finished_at: null,
        variants: [],
        variant_count: 0,
      }),
    })
    await page.goto(ROUTE)

    await expect(page.locator('header').getByText('Running')).toBeVisible()
    await expect(page.getByText('Stopped reporting')).toBeVisible()
    // Retry is offered for a stale run, per the real contract.
    await expect(page.getByRole('button', { name: /Retry run/ })).toBeVisible()
    // Reading it mutates nothing.
    expect(mutations).toEqual([])
  })

  test('shows a succeeded run without revision', async ({ page }) => {
    await installRun(page, { body: run({ variants: [variant()], variant_count: 1 }) })
    await page.goto(ROUTE)

    await expect(page.locator('header').getByText('Succeeded')).toBeVisible()
    await expect(page.getByText('None required')).toBeVisible()
    await expect(page.getByText(/needed no revision/)).toBeVisible()
    await expect(page.locator('article')).toHaveCount(1)
  })

  test('shows a succeeded run with a bounded revision and both texts', async ({ page }) => {
    await installRun(page)
    await page.goto(ROUTE)

    const revised = page.locator('article').filter({ hasText: 'Claim scan flagged' }).first()
    await revised.getByText('Generation and revision trace').click()
    await expect(revised.getByRole('heading', { name: 'Original AI draft' })).toBeVisible()
    await expect(revised.getByRole('heading', { name: 'After the bounded revision' })).toBeVisible()
    await expect(revised.getByText(REVISED_VARIANT.original_text)).toBeVisible()
    await expect(revised.getByText(REVISED_TEXT).first()).toBeVisible()
    await expect(revised.getByText('8,400').first()).toBeVisible()
  })

  test('keeps surviving variants readable on a partial run', async ({ page }) => {
    await installRun(page, {
      body: run({
        status: 'partial',
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
        variants: [variant({ critique: null, workflow_status: 'generated' })],
        variant_count: 1,
      }),
    })
    await page.goto(ROUTE)

    await expect(page.getByText(/completed only partially/i)).toBeVisible()
    await expect(page.getByText(/preserved below/)).toBeVisible()
    await expect(page.locator('article')).toHaveCount(1)
    // Partial runs are reviewable, per the real contract.
    await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible()
  })

  test('says a failed run produced nothing to review', async ({ page }) => {
    await installRun(page, {
      body: run({
        status: 'failed',
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
        variants: [],
        variant_count: 0,
      }),
    })
    await page.goto(ROUTE)

    await expect(page.getByText(/did not produce any variants/i)).toBeVisible()
    const drafts = page.locator('section', { has: page.getByRole('heading', { name: 'Drafts by audience segment' }) })
    await expect(
      drafts.getByText(/No variants were produced, so there is nothing to review/),
    ).toBeVisible()
    await expect(page.locator('article')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  })

  test('omits guidance and finish time when the run has neither', async ({ page }) => {
    await installRun(page, {
      body: run({ guidance: null, finished_at: null, status: 'running', variants: [], variant_count: 0 }),
    })
    await page.goto(ROUTE)

    await expect(page.getByText('Creative guidance supplied')).toHaveCount(0)
    await expect(page.getByText('Not finished')).toBeVisible()
  })

  test('reports an absent critique honestly', async ({ page }) => {
    await installRun(page, {
      body: run({ variants: [variant({ critique: null })], variant_count: 1 }),
    })
    await page.goto(ROUTE)

    const card = page.locator('article').first()
    await card.getByText('AI critique').click()
    await expect(card.getByText(/was not critiqued/i)).toBeVisible()
  })

  test('renders long campaign, segment and draft content safely', async ({ page }) => {
    await installRun(page, {
      body: run({
        input_snapshot: { ...run().input_snapshot, campaign_title: LONG_CAMPAIGN_TITLE },
        variants: [
          variant({
            segment_name_snapshot: LONG_SEGMENT_NAME,
            original_text: LONG_TEXT,
            final_text: LONG_TEXT,
          }),
        ],
        variant_count: 1,
      }),
    })
    await page.goto(ROUTE)

    await expect(page.getByRole('heading', { name: LONG_CAMPAIGN_TITLE, level: 1 })).toBeVisible()
    await expect(page.getByRole('heading', { name: LONG_SEGMENT_NAME })).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0)
    // Scoped to the page body: the AppShell wordmark legitimately truncates.
    expect(await page.locator('main .truncate').count()).toBe(0)
  })

  test('opens technical provenance without exposing internals', async ({ page }) => {
    await installRun(page)
    await page.goto(ROUTE)

    const details = page.locator('details', { hasText: 'Technical provenance' }).first()
    expect(await details.evaluate((node) => node.open)).toBe(false)
    await page.getByText('Technical provenance').click()
    expect(await details.evaluate((node) => node.open)).toBe(true)

    await expect(page.getByText('Prompt version')).toBeVisible()
    await expect(page.getByText('2 of 3 maximum')).toBeVisible()
    const text = await page.locator('body').innerText()
    expect(text).not.toMatch(/sk-|Authorization|Traceback|system prompt|chain.of.thought/i)
  })

  test('exposes no mutation control for a protected showcase run', async ({ page }) => {
    const mutations = countMutations(page)
    await installRun(page, {
      body: run({
        status: 'partial',
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
      campaign: SHOWCASE_CAMPAIGN,
    })
    await page.goto(ROUTE)

    await expect(page.getByText(/Reviewing these variants is unavailable/)).toBeVisible()
    for (const name of [/^Approve$/, /^Reject$/, /^Edit$/, /Retry run/, /delete/i]) {
      await expect(page.getByRole('button', { name })).toHaveCount(0)
    }
    // Still fully readable.
    await expect(page.getByText(ORIGINAL_TEXT)).toBeVisible()
    await expect(page.getByText('Bounded AI workflow')).toBeVisible()
    expect(mutations).toEqual([])
  })
})

test.describe('edit validation', () => {
  const openEditor = async (page) => {
    await installRun(page, { body: run({ variants: [variant()], variant_count: 1 }) })
    await page.goto(ROUTE)
    await page.locator('article').first().getByRole('button', { name: 'Edit' }).click()
    return page.getByRole('dialog')
  }

  test('refuses empty, whitespace and short text without sending a request', async ({ page }) => {
    const mutations = countMutations(page)
    const dialog = await openEditor(page)
    const textarea = dialog.getByLabel('Message text')
    const save = dialog.getByRole('button', { name: 'Save edit' })

    for (const value of ['', '     \n   ', 'x'.repeat(39)]) {
      await textarea.fill(value)
      await save.click()
      await expect(dialog).toBeVisible()
      expect(await textarea.evaluate((node) => node.validity.valid)).toBe(false)
    }
    expect(mutations).toEqual([])

    // 40 characters is the first accepted length.
    await textarea.fill('y'.repeat(40))
    expect(await textarea.evaluate((node) => node.validity.valid)).toBe(true)
  })

  test('caps the field at 4000 characters', async ({ page }) => {
    const dialog = await openEditor(page)
    const textarea = dialog.getByLabel('Message text')

    await expect(textarea).toHaveAttribute('maxlength', '4000')
    await textarea.fill('z'.repeat(4000))
    expect((await textarea.inputValue()).length).toBe(4000)
    expect(await textarea.evaluate((node) => node.validity.valid)).toBe(true)

    // 4001 cannot be entered at all; the field holds the contract's maximum.
    await textarea.fill('z'.repeat(4001))
    expect((await textarea.inputValue()).length).toBe(4000)
  })

  test('cancel keeps the authoritative server text', async ({ page }) => {
    const mutations = countMutations(page)
    const dialog = await openEditor(page)
    const textarea = dialog.getByLabel('Message text')

    expect(await textarea.inputValue()).toBe(ORIGINAL_TEXT)
    await textarea.fill('A discarded synthetic draft that must never reach the server at all.')
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    await expect(dialog).toBeHidden()
    expect(mutations).toEqual([])
    await expect(page.locator('article').first().getByText(ORIGINAL_TEXT)).toBeVisible()
  })

  test('is keyboard operable, labelled, and closes on Escape', async ({ page }) => {
    const dialog = await openEditor(page)
    await expect(dialog).toHaveAttribute('aria-modal', 'true')

    const textarea = dialog.getByLabel('Message text')
    await textarea.focus()
    await expect(textarea).toBeFocused()
    // Enter inside the multiline field never submits.
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('A second synthetic line for the fictional draft under review here.')
    await expect(dialog).toBeVisible()
    expect(await textarea.inputValue()).toContain('\n')

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})

test.describe('mutation failures', () => {
  test('keeps every value after a failed review — injected 409', async ({ page }) => {
    const seen = watchBrowser(page)
    await installRun(page, { body: run({ variants: [variant()], variant_count: 1 }) })

    let patches = 0
    await page.route('**/variants/**', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      patches += 1
      if (patches === 1) return json(route, CONFLICT_BODY, 409)
      return json(route, variant({ review_status: 'approved' }))
    })

    await page.goto(ROUTE)
    const card = page.locator('article').first()
    await card.getByText('Generation and revision trace').click()
    await card.getByRole('button', { name: 'Approve' }).click()

    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Only variants from a completed or partial run can be reviewed.')
    expect(await alert.innerText()).not.toMatch(/Traceback|sk-|httpx|Authorization/i)

    // Draft, critique and claim-scan evidence all survive the failure.
    await expect(card.getByText(ORIGINAL_TEXT).first()).toBeVisible()
    await expect(card.getByRole('heading', { name: /Original AI draft/ })).toBeVisible()
    await expect(card.getByText(/No unsupported digit-based/)).toBeVisible()

    // No automatic retry, and the control is usable again.
    await page.waitForTimeout(0)
    expect(patches).toBe(1)
    await expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled()

    // One explicit subsequent attempt sends exactly one new request.
    await card.getByRole('button', { name: 'Approve' }).click()
    await expect.poll(() => patches).toBe(2)

    expect(seen.reactWarnings).toEqual([])
    expect(seen.pageErrors).toEqual([])
  })

  test('keeps the parent readable after a failed retry — injected 409', async ({ page }) => {
    const seen = watchBrowser(page)
    await installRun(page, {
      body: run({
        status: 'failed',
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
        variants: [],
        variant_count: 0,
      }),
    })

    let retries = 0
    await page.route('**/retry', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      retries += 1
      return json(route, RETRY_CONFLICT_BODY, 409)
    })

    await page.goto(ROUTE)
    await page.getByRole('button', { name: /Retry run/ }).click()

    const alert = page.getByRole('alert').filter({ hasText: /already been retried/ })
    await expect(alert).toBeVisible()
    expect(await alert.innerText()).not.toMatch(/Traceback|sk-|httpx/i)

    // The parent is untouched and still fully readable at its own address.
    await expect(page).toHaveURL(new RegExp(`${ROUTE}$`))
    await expect(page.locator('header').getByText('Failed')).toBeVisible()
    await expect(page.getByText(/did not produce any variants/i)).toBeVisible()

    // No automatic retry; one explicit attempt sends exactly one request.
    await page.waitForTimeout(0)
    expect(retries).toBe(1)
    await expect(page.getByRole('button', { name: /Retry run/ })).toBeEnabled()
    await page.getByRole('button', { name: /Retry run/ }).click()
    await expect.poll(() => retries).toBe(2)

    expect(seen.reactWarnings).toEqual([])
    expect(seen.pageErrors).toEqual([])
  })
})
