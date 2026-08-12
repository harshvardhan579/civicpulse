import { expect, test } from '@playwright/test'

import {
  LONG_CAMPAIGN_TITLE,
  LONG_SEGMENT_NAME,
  LONG_TEXT,
  installRun,
  run,
  variant,
} from './support/messageRunDetailFixtures.js'

/**
 * Message Run Detail responsive, keyboard and zoom acceptance.
 *
 * Reads are served from **controlled fixtures** so the same run can be posed
 * at every viewport without creating a record per viewport. The DOM under test
 * is the real component tree; only the data is fixed. Live-backend behaviour is
 * proved in `message-run-acceptance.spec.js`, not here.
 */

const ROUTE = '/messages/runs/fx-run'

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '390x844', width: 390, height: 844 },
  { name: '360x800', width: 360, height: 800 },
]

const CRITICAL =
  'h1, h2, h3, h4, h5, label, [role="alert"], button, summary, time, dt, dd'

const overflow = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )

const clipped = (page, selector) =>
  page.evaluate((sel) => {
    const width = document.documentElement.clientWidth
    return [...document.querySelectorAll(sel)]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        if (box.width === 0 && box.height === 0) return false
        return (
          element.scrollWidth > element.clientWidth + 1 ||
          box.right > width + 1 ||
          box.left < -1 ||
          getComputedStyle(element).textOverflow === 'ellipsis'
        )
      })
      .map((element) => `${element.tagName}: ${element.textContent.trim().slice(0, 50)}`)
  }, selector)

/** A partial run: an outcome alert, review actions, retry and mixed evidence. */
const richRun = () =>
  run({
    status: 'partial',
    error_code: 'provider_error',
    error_message: 'The AI provider could not complete this request.',
    retry_of_run_id: 'fx-parent',
  })

for (const viewport of VIEWPORTS) {
  test.describe(`viewport ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('renders the whole record without overflow or clipping', async ({ page }) => {
      await installRun(page, { body: richRun() })
      await page.goto(ROUTE)

      // Open every disclosure so critique, claim scan and provenance are laid out.
      await page.getByText('Technical provenance').click()
      for (const card of await page.locator('article').all()) {
        await card.getByText('AI critique').click()
        await card.getByText('Generation and revision trace').click()
      }

      expect(await overflow(page)).toBeLessThanOrEqual(0)
      expect(await clipped(page, CRITICAL)).toEqual([])

      // One h1, one copy of every mutation action per variant, no duplicated DOM.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      const articles = await page.locator('article').count()
      await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(articles)
      await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(articles)
      await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(articles)
      await expect(page.getByRole('button', { name: /Retry run/ })).toHaveCount(1)

      // Nothing disappears purely because the viewport narrowed.
      await expect(page.getByRole('link', { name: /Back to Message Studio/ })).toBeVisible()
      await expect(page.getByText('Bounded AI workflow')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Drafts by audience segment' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'an earlier run' })).toBeVisible()
      await expect(page.getByText('Prompt version')).toBeVisible()
      await expect(page.getByText(/Grounding/).first()).toBeVisible()
      await expect(page.getByText('8,400').first()).toBeVisible()

      // Logical DOM order: header, workflow, lineage, drafts, provenance.
      const order = await page.evaluate(() => {
        const marks = [
          'h1',
          '#workflow-trace-heading',
          '#retry-heading',
          '#drafts-heading',
          'details:last-of-type',
        ]
        const nodes = marks.map((selector) => document.querySelector(selector))
        return nodes.every(
          (node, index) =>
            index === 0 ||
            (node &&
              nodes[index - 1] &&
              nodes[index - 1].compareDocumentPosition(node) &
                Node.DOCUMENT_POSITION_FOLLOWING) > 0,
        )
      })
      expect(order).toBe(true)
    })

    test('stacks the original/revision comparison when there is no room for two', async ({
      page,
    }) => {
      await installRun(page)
      await page.goto(ROUTE)

      const revised = page.locator('article').filter({ hasText: 'Claim scan flagged' }).first()
      await revised.getByText('Generation and revision trace').click()

      const columns = await revised.evaluate((card) => {
        const original = card.querySelector('h5')?.closest('div')
        void original
        const sections = [...card.querySelectorAll('section')]
        const [left, right] = sections.slice(-2)
        if (!left || !right) return null
        return {
          leftTop: Math.round(left.getBoundingClientRect().top),
          rightTop: Math.round(right.getBoundingClientRect().top),
          leftWidth: Math.round(left.getBoundingClientRect().width),
        }
      })
      expect(columns).not.toBeNull()

      if (viewport.width >= 768) {
        // Side by side, and each column keeps a readable measure.
        expect(Math.abs(columns.leftTop - columns.rightTop)).toBeLessThanOrEqual(4)
        expect(columns.leftWidth).toBeGreaterThan(220)
      } else {
        // Stacked: the revision sits below the original.
        expect(columns.rightTop).toBeGreaterThan(columns.leftTop)
      }

      expect(await overflow(page)).toBeLessThanOrEqual(0)
      expect(await clipped(page, CRITICAL)).toEqual([])
    })

    test('keeps validation readable and uncovered inside the editor', async ({ page }) => {
      await installRun(page, { body: run({ variants: [variant()], variant_count: 1 }) })
      await page.goto(ROUTE)

      await page.locator('article').first().getByRole('button', { name: 'Edit' }).click()
      const dialog = page.getByRole('dialog')
      const textarea = dialog.getByLabel('Message text')
      await textarea.fill('too short')
      await dialog.getByRole('button', { name: 'Save edit' }).click()

      await expect(dialog).toBeVisible()
      // The field the browser refused is on screen and not covered.
      await expect(textarea).toBeInViewport()
      const covered = await textarea.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 8)
        return !(hit && (element.contains(hit) || hit.contains(element) || hit === element))
      })
      expect(covered).toBe(false)
      expect(await overflow(page)).toBeLessThanOrEqual(0)
    })

    test('wraps long campaign, segment and draft content', async ({ page }) => {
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
      expect(await overflow(page)).toBeLessThanOrEqual(0)
      expect(await clipped(page, CRITICAL)).toEqual([])
      expect(await page.locator('main .truncate').count()).toBe(0)
    })
  })
}

test.describe('mobile specifics', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('reaches Messages through exactly one shared navigation source', async ({ page }) => {
    await installRun(page)
    await page.goto(ROUTE)

    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden()
    const trigger = page.getByRole('button', { name: /open navigation menu/i })
    await trigger.focus()
    await page.keyboard.press('Enter')

    const drawer = page.getByRole('dialog')
    await expect(drawer.getByRole('link', { name: 'Messages' })).toHaveCount(1)
    await drawer.getByRole('link', { name: 'Messages' }).click()
    await expect(page.getByRole('heading', { name: 'Message Studio', level: 1 })).toBeVisible()
  })

  test('keeps review actions usable with adequate touch targets', async ({ page }) => {
    await installRun(page, { body: run({ variants: [variant()], variant_count: 1 }) })
    await page.goto(ROUTE)

    const card = page.locator('article').first()
    for (const name of ['Approve', 'Reject', 'Edit']) {
      const button = card.getByRole('button', { name })
      await button.scrollIntoViewIfNeeded()
      await expect(button).toBeInViewport()
      const box = await button.boundingBox()
      expect(box.height).toBeGreaterThanOrEqual(32)
    }
    // The action row wraps rather than forcing the page sideways.
    expect(await overflow(page)).toBeLessThanOrEqual(0)

    const footerPosition = await page.evaluate(
      () => getComputedStyle(document.querySelector('footer')).position,
    )
    expect(['static', 'relative']).toContain(footerPosition)
  })
})

test.describe('keyboard operation', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('reaches every control and operates the disclosures natively', async ({ page }) => {
    await installRun(page, { body: richRun() })
    await page.goto(ROUTE)

    const back = page.getByRole('link', { name: /Back to Message Studio/ })
    await back.focus()
    await expect(back).toBeFocused()
    expect(await back.evaluate((node) => node.tagName)).toBe('A')

    // A native <summary> toggles on Enter and on Space.
    const critique = page.locator('article').first().getByText('AI critique')
    const details = await critique.evaluate((node) => node.closest('details').open)
    expect(details).toBe(false)
    await critique.focus()
    await page.keyboard.press('Enter')
    expect(await critique.evaluate((node) => node.closest('details').open)).toBe(true)
    await page.keyboard.press('Enter')
    expect(await critique.evaluate((node) => node.closest('details').open)).toBe(false)

    // Critique content follows its summary in the DOM.
    await page.keyboard.press('Enter')
    const inOrder = await page.locator('article').first().evaluate((card) => {
      const summary = [...card.querySelectorAll('summary')].find((s) =>
        s.textContent.includes('AI critique'),
      )
      const body = summary.closest('details').querySelector('dl')
      return (
        (summary.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING) > 0
      )
    })
    expect(inOrder).toBe(true)

    for (const name of ['Approve', 'Reject', 'Edit']) {
      const button = page.locator('article').first().getByRole('button', { name })
      await button.focus()
      await expect(button).toBeFocused()
    }

    const retry = page.getByRole('button', { name: /Retry run/ })
    await retry.focus()
    await expect(retry).toBeFocused()

    const parent = page.getByRole('link', { name: 'an earlier run' })
    await parent.focus()
    await expect(parent).toBeFocused()

    const provenance = page.getByText('Technical provenance')
    await provenance.focus()
    await page.keyboard.press('Enter')
    expect(await provenance.evaluate((node) => node.closest('details').open)).toBe(true)
  })

  test('shows a focus ring separated from a filled action', async ({ page }) => {
    await installRun(page, { body: run({ variants: [variant()], variant_count: 1 }) })
    await page.goto(ROUTE)

    await page.locator('article').first().getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog')
    const textarea = dialog.getByLabel('Message text')
    await textarea.fill('A sufficiently long synthetic replacement draft for this fictional run.')
    // Reach the filled Save action by keyboard so :focus-visible genuinely
    // applies. Tabbed rather than focused programmatically, and counted rather
    // than assumed: the dialog also contains a disclosure and Cancel.
    await textarea.focus()
    const save = dialog.getByRole('button', { name: 'Save edit' })
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press('Tab')
      if (await save.evaluate((node) => node === document.activeElement)) break
    }
    await expect(save).toBeFocused()

    const indicator = await save.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
        outlineOffset: parseFloat(style.outlineOffset),
        boxShadow: style.boxShadow,
      }
    })
    expect(indicator.outlineStyle).toBe('solid')
    expect(indicator.outlineWidth).toBeGreaterThanOrEqual(2)
    expect(indicator.outlineOffset).toBeGreaterThanOrEqual(2)
    expect(indicator.boxShadow).not.toBe('none')
  })
})

/**
 * Effective 200% zoom, using the method accepted in Phase 4 and reused in
 * Phase 5B: a 720x450 CSS viewport at deviceScaleFactor 2. The layout genuinely
 * reflows to 720 CSS pixels — this is not an image scaled up.
 */
test.describe('effective 200% zoom', () => {
  test.use({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 })

  test('reflows the whole record without horizontal scrolling', async ({ page }) => {
    await installRun(page, { body: richRun() })
    await page.goto(ROUTE)

    expect(await page.evaluate(() => window.innerWidth)).toBe(720)
    expect(await page.evaluate(() => window.innerHeight)).toBe(450)
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2)
    expect(await overflow(page)).toBeLessThanOrEqual(0)

    for (const locator of [
      page.getByRole('link', { name: /Back to Message Studio/ }),
      page.getByRole('heading', { level: 1 }),
      page.getByText('Bounded AI workflow'),
      page.getByRole('link', { name: 'an earlier run' }),
      page.getByRole('button', { name: /Retry run/ }),
      page.getByRole('heading', { name: 'Drafts by audience segment' }),
      page.locator('article').first().getByRole('button', { name: 'Approve' }),
      page.getByText('Technical provenance'),
    ]) {
      await locator.first().scrollIntoViewIfNeeded()
      await expect(locator.first()).toBeVisible()
      expect(await overflow(page)).toBeLessThanOrEqual(0)
    }
    expect(await clipped(page, CRITICAL)).toEqual([])

    // The outcome alert stays reachable and uncovered at this zoom.
    await page.getByText(/completed only partially/i).scrollIntoViewIfNeeded()
    const alert = page.getByRole('alert').first()
    await expect(alert).toBeVisible()
    const covered = await alert.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 6)
      return !(hit && (element.contains(hit) || hit.contains(element) || hit === element))
    })
    expect(covered).toBe(false)
  })
})
