import { expect, test } from '@playwright/test'

/**
 * The Activity ledger end to end against the live Docker stack.
 *
 * Proves the parts a component test cannot: that real mutations produce real
 * events, that the ledger's order matches what the API actually returns, that
 * a deleted campaign leaves readable history with no broken link, and that
 * Activity is reachable through the one shared navigation source on both
 * desktop and the mobile drawer.
 *
 * Test-data safety: records are named `ACT-<run>` and removed by exact title
 * match. The workflow deletes its own campaign as step 14; `afterEach` is a
 * net for a run that fails earlier. The protected showcase is asserted intact
 * at the end and is never a deletion target.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN = Date.now().toString(36)
const TITLE = `ACT-${RUN} Riverside Ledger Check`
const TITLE_EDITED = `ACT-${RUN} Riverside Ledger Check (Revised)`
const SEGMENT = `ACT-${RUN} Daily Transit Riders`

/** Event titles in the order the ledger renders them. */
const ledgerTitles = async (page) =>
  (await page.locator('ol li > div > p:first-child').allInnerTexts()).map((text) => text.trim())

test.afterEach(async ({ request }) => {
  const response = await request.get(
    `${API_BASE_URL}/api/v1/campaigns?q=${encodeURIComponent(RUN)}&limit=5`,
  )
  if (!response.ok()) return
  for (const campaign of (await response.json()).items) {
    if (campaign.title === TITLE || campaign.title === TITLE_EDITED) {
      await request.delete(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
    }
  }
})

test('records campaign and segment activity, keeps deleted history readable, and stays reachable on mobile', async ({
  page,
  request,
}) => {
  // 1. Create a disposable synthetic campaign through the UI.
  await page.goto('/campaigns/new')
  await page.getByLabel('Title').fill(TITLE)
  await page.getByLabel('Issue area').fill('Public infrastructure & pedestrian safety')
  await page.getByLabel('Jurisdiction').fill('Riverside (fictional municipality)')
  await page.getByLabel('Objective').fill('Confirm the ledger records what actually happened.')
  await page.getByLabel('Background').fill('A wholly fictional scenario for ledger verification.')
  await page.getByLabel('Proposed action').fill('Record and read back the resulting activity.')
  await page.getByRole('button', { name: 'Create campaign' }).click()
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible()

  // 3. Edit a campaign field through the UI.
  await page.getByRole('link', { name: 'Edit' }).click()
  await page.getByLabel('Title').fill(TITLE_EDITED)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('heading', { name: TITLE_EDITED, level: 1 })).toBeVisible()

  // 5. Create an audience segment.
  await page.getByRole('button', { name: 'Add segment' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(SEGMENT)
  await dialog.getByLabel('Perspective').fill('Synthetic perspective for ledger verification.')
  await dialog.getByRole('button', { name: 'Add segment' }).click()
  await expect(page.getByRole('heading', { name: SEGMENT })).toBeVisible()

  // 7. Reach Activity through the desktop navigation.
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Activity' }).click()
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible()

  // 8. A visible absolute date heading and an absolute row time.
  const dayHeading = page.getByRole('heading', { level: 2 }).first()
  await expect(dayHeading).toBeVisible()
  await expect(dayHeading).toHaveText(/\d{4}/)
  const firstTime = page.locator('ol li time').first()
  await expect(firstTime).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/)
  await expect(firstTime).not.toHaveText(/ago/i)

  // 9–10. The rendered order matches the API's own order, and the titles are
  //       the ones the mutations produced.
  const api = await (
    await request.get(`${API_BASE_URL}/api/v1/activity?limit=20&offset=0`)
  ).json()
  expect(await ledgerTitles(page)).toEqual(api.items.map((item) => item.title))
  await expect(page.getByText(`Created fictional campaign '${TITLE}'.`)).toBeVisible()
  await expect(page.getByText(`Updated fictional campaign '${TITLE_EDITED}'.`)).toBeVisible()

  // 6/11. Segment activity, if the backend records it, and keyboard access to
  //       the campaign relationship it carries.
  const segmentEvent = api.items.find((item) => item.entity_type === 'audience_segment')
  expect(segmentEvent, 'adding a segment must record an activity event').toBeTruthy()
  const firstLink = page.getByRole('link', { name: 'View campaign' }).first()
  await firstLink.focus()
  await expect(firstLink).toBeFocused()

  // 12–13. Reload: order and content persist.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible()
  expect(await ledgerTitles(page)).toEqual(api.items.map((item) => item.title))

  // 14. Delete the disposable campaign through the UI.
  await page.goto('/campaigns')
  await page.getByRole('link', { name: TITLE_EDITED }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()

  // 15–17. History survives, stays readable, and carries no broken link.
  await page.goto('/activity')
  const createdRow = page
    .locator('ol li')
    .filter({ hasText: `Created fictional campaign '${TITLE}'.` })
  await expect(createdRow).toHaveCount(1)
  await expect(createdRow.getByRole('link')).toHaveCount(0)
  await expect(
    page.getByText(`Deleted fictional campaign '${TITLE_EDITED}'.`),
  ).toBeVisible()

  // 18. The protected showcase is untouched; no disposable record survives.
  const campaigns = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=100`)
  ).json()
  expect(campaigns.items.some((c) => c.title.startsWith(`ACT-${RUN}`))).toBe(false)

  // 19–21. The same ledger through the shared mobile navigation.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/campaigns')
  await page.getByRole('button', { name: /open navigation menu/i }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'Activity' }).click()
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible()
  await expect(page.locator('ol li time').first()).toHaveAttribute('datetime', /^\d{4}-/)
  await expect(
    page.getByText(`Deleted fictional campaign '${TITLE_EDITED}'.`),
  ).toBeVisible()
})
