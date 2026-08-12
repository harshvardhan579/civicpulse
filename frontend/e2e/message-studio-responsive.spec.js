import { expect, test } from '@playwright/test'

import { CAMPAIGNS, LONG_CAMPAIGN, installStudioReads } from './support/messageStudioFixtures.js'

/**
 * Message Studio responsive, keyboard and zoom acceptance.
 *
 * Reads are served from **controlled fixtures** so the same campaign, the same
 * segments and the same long-content case can be posed at every viewport
 * without creating a record per viewport. The DOM under test is the real
 * component tree; only the data is fixed. Live-backend behaviour is proved in
 * `message-studio-acceptance.spec.js`, not here.
 */

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '390x844', width: 390, height: 844 },
  { name: '360x800', width: 360, height: 800 },
]

/** Critical elements that must never be clipped or pushed outside the page. */
const CRITICAL = 'h1, h2, label, legend, [role="alert"], button[type="submit"], select, textarea'

async function overflow(page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
}

async function clippedCritical(page, selector) {
  return page.evaluate((sel) => {
    const width = document.documentElement.clientWidth
    return [...document.querySelectorAll(sel)]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        if (box.width === 0 && box.height === 0) return false
        const overflows = element.scrollWidth > element.clientWidth + 1
        const outside = box.right > width + 1 || box.left < -1
        const ellipsis = getComputedStyle(element).textOverflow === 'ellipsis'
        return overflows || outside || ellipsis
      })
      .map((element) => `${element.tagName}: ${element.textContent.trim().slice(0, 50)}`)
  }, selector)
}

for (const viewport of VIEWPORTS) {
  test.describe(`viewport ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('lays the authoring workflow out without overflow or clipping', async ({ page }) => {
      await installStudioReads(page)
      await page.goto('/messages?campaign=fx-1')
      await page.getByLabel(/Daily Transit Riders/).check()

      expect(await overflow(page)).toBeLessThanOrEqual(0)
      expect(await clippedCritical(page, CRITICAL)).toEqual([])

      // One semantic form, one h1, one primary action — at every width.
      await expect(page.locator('form')).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('button', { name: /Generate and evaluate/ })).toHaveCount(1)

      // No functionality disappears purely because the viewport narrowed.
      for (const label of ['Select a campaign', 'Channel', 'Message objective', 'Variants per segment']) {
        await expect(page.getByLabel(label)).toBeVisible()
      }
      await expect(page.getByLabel(/Creative guidance/)).toBeVisible()
      await expect(page.getByRole('region', { name: 'Review the brief' })).toBeVisible()

      // The provider disclosure stays reachable rather than being dropped.
      await expect(page.getByText('Deterministic AI demo')).toBeVisible()

      // No duplicated responsive markup: each control exists exactly once.
      await expect(page.getByRole('group', { name: /Audience segments/ })).toHaveCount(1)
      await expect(page.getByRole('checkbox')).toHaveCount(2)

      // Logical DOM order: campaign, then segments, then instructions,
      // then the brief, then the action.
      const order = await page.evaluate(() => {
        const marks = [
          '#studio-campaign',
          'input[type=checkbox]',
          '#studio-channel',
          '#studio-guidance',
          '#studio-review-heading',
          'button[type=submit]',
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

    test('keeps validation readable and uncovered, and the action out of the way', async ({
      page,
    }) => {
      await installStudioReads(page)
      await page.goto('/messages?campaign=fx-1')

      await page.getByRole('button', { name: /Generate and evaluate/ }).click()
      const alert = page.getByRole('alert')
      await expect(alert).toBeVisible()
      expect(await clippedCritical(page, '[role="alert"]')).toEqual([])

      // Nothing fixed or sticky sits on top of the message or the focused
      // control: the topmost element at each centre is the element itself.
      const covered = await page.evaluate(() => {
        const targets = [document.querySelector('[role="alert"]'), document.activeElement]
        return targets
          .filter(Boolean)
          .filter((element) => {
            const box = element.getBoundingClientRect()
            if (box.width === 0 || box.height === 0) return false
            if (box.top < 0 || box.bottom > innerHeight) return false
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            )
            return !(hit && (element.contains(hit) || hit.contains(element)))
          })
          .map((element) => element.tagName)
      })
      expect(covered).toEqual([])
      expect(await overflow(page)).toBeLessThanOrEqual(0)
    })

    test('wraps long campaign and segment names instead of truncating them', async ({ page }) => {
      await installStudioReads(page, { campaigns: CAMPAIGNS })
      await page.goto('/messages?campaign=fx-4')

      await expect(
        page.locator('p').filter({ hasText: LONG_CAMPAIGN.title }).first(),
      ).toBeVisible()
      expect(await overflow(page)).toBeLessThanOrEqual(0)
      expect(await clippedCritical(page, CRITICAL)).toEqual([])

      // Long guidance stays usable and never widens the page.
      const guidance = page.getByLabel(/Creative guidance/)
      await guidance.fill('Synthetic guidance. '.repeat(24).trim())
      expect(await overflow(page)).toBeLessThanOrEqual(0)
      await expect(guidance).toBeVisible()
    })
  })
}

test.describe('mobile navigation', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('reaches Messages through exactly one shared navigation source', async ({ page }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')

    // The desktop rail is hidden at this width; the drawer is the only source.
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden()

    const trigger = page.getByRole('button', { name: /open navigation menu/i })
    await trigger.focus()
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Enter')

    const drawer = page.getByRole('dialog')
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('link', { name: 'Messages' })).toHaveCount(1)
    await drawer.getByRole('link', { name: 'Messages' }).click()
    await expect(page.getByRole('heading', { name: 'Message Studio', level: 1 })).toBeVisible()
    expect(await overflow(page)).toBeLessThanOrEqual(0)
  })

  test('does not let the footer cover the end of the form', async ({ page }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')
    await page.getByLabel(/Daily Transit Riders/).check()

    const footerFixed = await page.evaluate(() => {
      const footer = document.querySelector('footer')
      return footer ? getComputedStyle(footer).position : null
    })
    expect(['static', 'relative']).toContain(footerFixed)

    const submit = page.getByRole('button', { name: /Generate and evaluate/ })
    await submit.scrollIntoViewIfNeeded()
    await expect(submit).toBeInViewport()
  })
})

test.describe('keyboard operation', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('walks the whole workflow with the keyboard alone', async ({ page }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')
    await expect(page.getByLabel('Select a campaign')).toBeVisible()

    const activeId = () => page.evaluate(() => document.activeElement?.id || '')

    // Tab reaches the campaign select, then each segment checkbox, then each
    // instruction control, then the primary action — in that order.
    await page.getByLabel('Select a campaign').focus()
    expect(await activeId()).toBe('studio-campaign')

    const reached = []
    for (let step = 0; step < 24; step += 1) {
      await page.keyboard.press('Tab')
      const element = await page.evaluate(() => {
        const node = document.activeElement
        if (!node) return null
        return { id: node.id, type: node.getAttribute('type'), tag: node.tagName }
      })
      if (!element) break
      if (element.type === 'checkbox') reached.push('checkbox')
      if (element.id) reached.push(element.id)
      if (element.tag === 'BUTTON' && !element.id) reached.push('submit')
      if (reached.includes('submit')) break
    }

    expect(reached.filter((entry) => entry === 'checkbox')).toHaveLength(2)
    expect(reached).toContain('studio-channel')
    expect(reached).toContain('studio-objective')
    expect(reached).toContain('studio-variants')
    expect(reached).toContain('studio-guidance')
    expect(reached).toContain('submit')
    // Segments come before instructions, which come before the action.
    expect(reached.indexOf('checkbox')).toBeLessThan(reached.indexOf('studio-channel'))
    expect(reached.indexOf('studio-guidance')).toBeLessThan(reached.indexOf('submit'))
  })

  test('toggles a segment with Space and keeps Enter inside guidance harmless', async ({
    page,
  }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')

    const first = page.getByLabel(/Daily Transit Riders/)
    await first.focus()
    await page.keyboard.press('Space')
    await expect(first).toBeChecked()
    await page.keyboard.press('Space')
    await expect(first).not.toBeChecked()
    await page.keyboard.press('Space')
    await expect(first).toBeChecked()

    let posts = 0
    await page.route('**/message-runs**', async (route) => {
      if (route.request().method() !== 'GET') posts += 1
      await route.fallback()
    })

    const guidance = page.getByLabel(/Creative guidance/)
    await guidance.focus()
    await page.keyboard.type('First line.')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Second line.')
    expect(await guidance.inputValue()).toBe('First line.\nSecond line.')
    await expect(page).toHaveURL(/\/messages\?campaign=fx-1$/)
    expect(posts).toBe(0)
  })

  test('shows a focus ring separated from a filled action', async ({ page }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')
    await page.getByLabel(/Daily Transit Riders/).check()

    // Reach the action by keyboard so :focus-visible genuinely applies.
    await page.getByLabel(/Creative guidance/).focus()
    await page.keyboard.press('Tab')
    const submit = page.getByRole('button', { name: /Generate and evaluate/ })
    await expect(submit).toBeFocused()

    const indicator = await submit.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineOffset: style.outlineOffset,
        boxShadow: style.boxShadow,
        outlineColor: style.outlineColor,
      }
    })
    expect(indicator.outlineStyle).toBe('solid')
    expect(parseFloat(indicator.outlineWidth)).toBeGreaterThanOrEqual(2)
    // The offset gap, filled by a light box-shadow, is what separates the ring
    // from the button's own accent fill.
    expect(parseFloat(indicator.outlineOffset)).toBeGreaterThanOrEqual(2)
    expect(indicator.boxShadow).not.toBe('none')
  })

  test('keeps history links reachable from the keyboard', async ({ page }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')

    const link = page.locator('ol li h3 a').first()
    await link.focus()
    await expect(link).toBeFocused()
    const outline = await link.evaluate((element) => getComputedStyle(element).outlineStyle)
    expect(outline).toBe('solid')
  })
})

/**
 * Effective 200% zoom, using the method accepted in Phase 4: a 720x450 CSS
 * viewport at deviceScaleFactor 2. The layout genuinely reflows to 720 CSS
 * pixels — this is not an image scaled up — and the resulting raster is
 * 1440x900.
 */
test.describe('effective 200% zoom', () => {
  test.use({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 })

  test('reflows at 200% without horizontal scrolling or hidden content', async ({ page }) => {
    await installStudioReads(page)
    await page.goto('/messages?campaign=fx-1')

    expect(await page.evaluate(() => window.innerWidth)).toBe(720)
    expect(await page.evaluate(() => window.innerHeight)).toBe(450)
    expect(await overflow(page)).toBeLessThanOrEqual(0)

    // Every stage of the workflow remains reachable by scrolling only down.
    await page.getByLabel(/Daily Transit Riders/).check()
    for (const locator of [
      page.getByLabel('Select a campaign'),
      page.getByRole('group', { name: /Audience segments/ }),
      page.getByLabel('Channel'),
      page.getByLabel(/Creative guidance/),
      page.getByRole('region', { name: 'Review the brief' }),
      page.getByRole('button', { name: /Generate and evaluate/ }),
      page.getByRole('heading', { name: 'Recent runs' }),
    ]) {
      await locator.scrollIntoViewIfNeeded()
      await expect(locator.first()).toBeVisible()
      expect(await overflow(page)).toBeLessThanOrEqual(0)
    }
    expect(await clippedCritical(page, CRITICAL)).toEqual([])

    // Validation context stays available and uncovered at this zoom.
    await page.getByLabel(/Daily Transit Riders/).uncheck()
    await page.getByRole('button', { name: /Generate and evaluate/ }).click()
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(page.getByLabel(/Daily Transit Riders/)).toBeFocused()
    expect(await overflow(page)).toBeLessThanOrEqual(0)
  })
})
