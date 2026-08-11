import { expect, test } from '@playwright/test'

/**
 * End-to-end campaign workflow against the live Docker stack (frontend on
 * :5173, API on :8000). Each `// N.` comment marks one required workflow
 * step so the test can be checked against that list line by line:
 *
 *   1. Open CivicPulse                              8. Edit a campaign field or status
 *   2. Confirm backend-connected state               9. Add or edit a segment after creation
 *   3. Open Campaigns                                10. Confirm corresponding activity
 *   4. Create a uniquely named E2E- campaign         11. Reload and confirm persistence
 *   5. Include an initial segment during creation    12. Delete through the UI
 *   6. Confirm navigation to detail                   13. Confirm campaign removal
 *   7. Confirm persisted campaign and segment content 14. Confirm retained deleted-campaign activity
 *
 * Test-data safety: every campaign/segment this spec creates is named with
 * an `E2E-` prefix plus a per-run id, so it can never collide with the two
 * seeded demo campaigns or a previous run's leftovers. The workflow's own
 * delete step (12–13) removes the campaign it created (cascading both
 * segments); `afterEach` is only a safety net for a run that fails before
 * reaching that step, and it removes rows by exact title match only — never
 * a wildcard, pattern, or bulk delete.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN_ID = Date.now().toString(36)
const CAMPAIGN_TITLE = `E2E-${RUN_ID} Coastal Cleanup Outreach`
const CAMPAIGN_TITLE_EDITED = `E2E-${RUN_ID} Coastal Cleanup Outreach (Updated)`
const INITIAL_SEGMENT_NAME = `E2E-${RUN_ID} Shoreline Volunteers`
const INITIAL_SEGMENT_PRIORITY = 'Weekend-only shift times'
const SECOND_SEGMENT_NAME = `E2E-${RUN_ID} Weekend Cleanup Crew`

test.afterEach(async ({ request }) => {
  const response = await request.get(
    `${API_BASE_URL}/api/v1/campaigns?q=${encodeURIComponent(RUN_ID)}&limit=5`,
  )
  if (!response.ok()) return
  const body = await response.json()
  for (const campaign of body.items) {
    if (campaign.title === CAMPAIGN_TITLE || campaign.title === CAMPAIGN_TITLE_EDITED) {
      await request.delete(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
    }
  }
})

test('create with an initial segment, edit, add a second segment, verify activity, reload, and delete', async ({
  page,
}) => {
  // 1. Open CivicPulse
  await page.goto('/')
  await expect(page.getByText('CivicPulse', { exact: true })).toBeVisible()

  // 2. Confirm backend-connected state
  await expect(page.getByText(/backend connected/i)).toBeVisible()

  // 3. Open Campaigns
  await page.getByRole('link', { name: 'Campaigns' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()

  // 4. Create a uniquely named E2E- campaign
  // The header link and the empty-state action share this name, and both
  // are present when the list is empty — which is the state a fresh
  // database starts in, and therefore the state CI always sees.
  await page.getByRole('link', { name: 'New campaign' }).first().click()
  await expect(page.getByRole('heading', { name: 'New campaign', level: 1 })).toBeVisible()

  await page.getByLabel('Title').fill(CAMPAIGN_TITLE)
  await page.getByLabel('Issue area').fill('Environment & coastal stewardship')
  await page.getByLabel('Jurisdiction').fill('E2E test jurisdiction (fictional)')
  await page
    .getByLabel('Objective')
    .fill('Coordinate three synthetic shoreline cleanup events within one fictional season.')
  await page
    .getByLabel('Background')
    .fill('Synthetic scenario created by an automated end-to-end test run; not a real campaign.')
  await page
    .getByLabel('Proposed action')
    .fill('Organize fictional volunteer shifts and publish a synthetic results summary after each event.')

  // 5. Include at least one initial synthetic segment during campaign creation.
  // The create form's "Initial synthetic audience segments" section takes zero
  // to five drafts; one is enough here, and it carries a priority so the
  // repeatable list fields are exercised through the same atomic POST.
  await page.getByRole('button', { name: /^Add audience segment/ }).click()
  await page.getByLabel('Segment 1 name').fill(INITIAL_SEGMENT_NAME)
  await page
    .getByLabel('Segment 1 perspective')
    .fill('Synthetic perspective: volunteers who can only attend weekend events.')
  await page.getByRole('button', { name: /^Add segment 1 priorities/ }).click()
  // `exact` because the row's own remove button is named "Remove segment 1
  // priorities entry 1", which a substring match would also pick up.
  await page
    .getByLabel('Segment 1 priorities entry 1', { exact: true })
    .fill(INITIAL_SEGMENT_PRIORITY)

  await page.getByRole('button', { name: 'Create campaign' }).click()

  // 6. Confirm navigation to detail
  await expect(page.getByRole('heading', { name: CAMPAIGN_TITLE, level: 1 })).toBeVisible()
  await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible()
  const campaignUrl = page.url()

  // 7. Confirm persisted campaign and segment content (the initial segment
  // was created atomically with the campaign — POST /api/v1/campaigns with
  // a nested `segments` array — so this is real, round-tripped server data,
  // not a client-side echo of the form).
  await expect(page.getByRole('heading', { name: INITIAL_SEGMENT_NAME })).toBeVisible()
  await expect(page.getByText(INITIAL_SEGMENT_PRIORITY)).toBeVisible()

  // 8. Edit a campaign field or status
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.getByRole('heading', { name: 'Edit campaign' })).toBeVisible()

  const titleField = page.getByLabel('Title')
  await expect(titleField).toHaveValue(CAMPAIGN_TITLE)
  await titleField.fill(CAMPAIGN_TITLE_EDITED)
  await page.getByLabel('Status').selectOption('ready')
  await page.getByRole('button', { name: 'Save changes' }).click()

  await expect(page.getByRole('heading', { name: CAMPAIGN_TITLE_EDITED })).toBeVisible()
  await expect(page.getByText('Ready', { exact: true }).first()).toBeVisible()

  // 9. Add or edit a segment after creation
  await page.getByRole('button', { name: 'Add segment' }).click()
  const addSegmentDialog = page.getByRole('dialog')
  await addSegmentDialog.getByLabel('Name').fill(SECOND_SEGMENT_NAME)
  await addSegmentDialog
    .getByLabel('Perspective')
    .fill('Synthetic perspective: joins cleanup events only on weekday evenings.')
  await addSegmentDialog.getByRole('button', { name: 'Add segment' }).click()
  await expect(addSegmentDialog).toBeHidden()
  await expect(page.getByRole('heading', { name: SECOND_SEGMENT_NAME })).toBeVisible()

  // 10. Confirm corresponding activity
  await page.goto('/activity')
  await expect(page.getByText(`Created fictional campaign '${CAMPAIGN_TITLE}'.`)).toBeVisible()
  await expect(
    page.getByText(
      `Added synthetic audience segment '${INITIAL_SEGMENT_NAME}' to '${CAMPAIGN_TITLE}'.`,
    ),
  ).toBeVisible()
  await expect(
    page.getByText(`Updated fictional campaign '${CAMPAIGN_TITLE_EDITED}'.`),
  ).toBeVisible()
  await expect(
    page.getByText(`Changed status of '${CAMPAIGN_TITLE_EDITED}' to ready.`),
  ).toBeVisible()
  await expect(
    page.getByText(
      `Added synthetic audience segment '${SECOND_SEGMENT_NAME}' to '${CAMPAIGN_TITLE_EDITED}'.`,
    ),
  ).toBeVisible()

  // 11. Reload and confirm persistence
  await page.goto(campaignUrl)
  await page.reload()
  await expect(page.getByRole('heading', { name: CAMPAIGN_TITLE_EDITED })).toBeVisible()
  await expect(page.getByRole('heading', { name: INITIAL_SEGMENT_NAME })).toBeVisible()
  await expect(page.getByRole('heading', { name: SECOND_SEGMENT_NAME })).toBeVisible()

  // 12. Delete through the UI
  await page.getByRole('button', { name: 'Delete' }).click()
  const deleteDialog = page.getByRole('dialog')
  await deleteDialog.getByRole('button', { name: 'Delete' }).click()

  // 13. Confirm campaign removal
  await expect(page).toHaveURL(/\/campaigns$/)
  await page.goto(campaignUrl)
  await expect(page.getByRole('alert')).toContainText(/campaign not found/i)

  // 14. Confirm retained deleted-campaign activity is understandable
  await page.goto('/activity')
  await expect(
    page.getByText(`Deleted fictional campaign '${CAMPAIGN_TITLE_EDITED}'.`),
  ).toBeVisible()
})
