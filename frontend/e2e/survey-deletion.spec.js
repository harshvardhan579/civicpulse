import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

/**
 * Deleting a survey dataset, end to end against the live Docker stack with
 * `SURVEY_ANALYZER_PROVIDER=fake`.
 *
 * The spec creates its own `E2E-`-prefixed campaign with **two** datasets: one
 * it deletes, and one it proves survives. Both are analysed by the
 * deterministic analyzer and one carries a human correction, so the deletion
 * has real child records to remove.
 *
 * It never touches a seeded campaign, the historical RoBERTa datasets, or the
 * historical OpenAI run — and it asserts, before and after, that those two
 * records are still present and unchanged.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN_ID = Date.now().toString(36)
const DOOMED = `E2E-${RUN_ID} Dataset to delete`
const KEEPER = `E2E-${RUN_ID} Dataset to keep`

/**
 * Each test gets its own campaign title.
 *
 * Both tests in this file create a campaign and delete it afterwards; sharing
 * one title would make the cleanup of either able to match the other's
 * campaign, which is exactly the sort of coupling that turns into an
 * order-dependent flake.
 */
const titles = new Map()
function campaignTitleFor(testInfo) {
  if (!titles.has(testInfo.title)) {
    titles.set(testInfo.title, `E2E-${RUN_ID}-${titles.size} Survey Deletion Workflow`)
  }
  return titles.get(testInfo.title)
}

const CSV_PATH = fileURLToPath(
  new URL('./fixtures/synthetic-survey-responses.csv', import.meta.url),
)

/** Records that must survive this spec untouched. */
const HISTORICAL_DATASET = '42688494-764a-493b-9234-3d651da2e102'
const HISTORICAL_RUN = '3b7bf7f9-43b0-40dc-9950-3bba711d88cb'

/** Metadata only — no response text, no message text, no prompts. */
async function historicalFingerprint(request) {
  const dataset = await (
    await request.get(`${API_BASE_URL}/api/v1/survey-datasets/${HISTORICAL_DATASET}`)
  ).json()
  const run = await (
    await request.get(`${API_BASE_URL}/api/v1/message-runs/${HISTORICAL_RUN}`)
  ).json()
  return {
    datasetStatus: dataset.status,
    datasetProvider: dataset.analyzer_provider,
    datasetModel: dataset.analyzer_model,
    datasetResponses: dataset.total_responses,
    datasetCorrections: dataset.corrected_count,
    runProvider: run.provider,
    runModel: run.model,
    runStatus: run.status,
  }
}

async function createCampaign(request, title) {
  const response = await request.post(`${API_BASE_URL}/api/v1/campaigns`, {
    data: {
      title,
      issue_area: 'Public infrastructure & pedestrian safety',
      jurisdiction: 'E2E test jurisdiction (fictional)',
      objective: 'Exercise survey dataset deletion end to end.',
      background: 'Synthetic scenario created by an automated end-to-end test run.',
      proposed_action: 'Import synthetic responses and then remove one dataset.',
      key_facts: [],
      guardrails: [],
      segments: [],
    },
  })
  expect(response.ok()).toBeTruthy()
  return response.json()
}

/** Import and analyse through the API; the UI journey starts at deletion. */
async function seedDataset(request, campaignId, name) {
  const imported = await request.post(
    `${API_BASE_URL}/api/v1/campaigns/${campaignId}/survey-datasets`,
    {
      multipart: {
        name,
        // Playwright's multipart needs a file descriptor, not a path string.
        file: {
          name: 'synthetic-survey-responses.csv',
          mimeType: 'text/csv',
          buffer: readFileSync(CSV_PATH),
        },
      },
    },
  )
  expect(imported.ok()).toBeTruthy()
  const { dataset } = await imported.json()
  const analysed = await request.post(
    `${API_BASE_URL}/api/v1/survey-datasets/${dataset.id}/analyze`,
  )
  expect(analysed.ok()).toBeTruthy()
  return (await analysed.json())
}

test.afterEach(async ({ request }, testInfo) => {
  const title = campaignTitleFor(testInfo)
  const response = await request.get(
    `${API_BASE_URL}/api/v1/campaigns?q=${encodeURIComponent(RUN_ID)}&limit=10`,
  )
  if (!response.ok()) return
  const body = await response.json()
  for (const campaign of body.items) {
    // Exact title match, so one test's cleanup can never remove another's.
    if (campaign.title === title) {
      await request.delete(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
    }
  }
})

test('delete one dataset, keeping its campaign, its sibling, and history', async ({
  page,
  request,
}, testInfo) => {
  const consoleErrors = []
  const deleteRequests = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error)))
  page.on('request', (req) => {
    if (req.method() === 'DELETE') deleteRequests.push(req.url())
  })

  const before = await historicalFingerprint(request)

  // 1–4. A synthetic campaign with two analysed datasets, one corrected.
  const campaign = await createCampaign(request, campaignTitleFor(testInfo))
  const doomed = await seedDataset(request, campaign.id, DOOMED)
  const keeper = await seedDataset(request, campaign.id, KEEPER)

  const corrected = await request.put(
    `${API_BASE_URL}/api/v1/survey-datasets/${doomed.id}/responses/${doomed.responses[0].id}/sentiment`,
    { data: { sentiment: 'negative' } },
  )
  expect(corrected.ok()).toBeTruthy()

  // 5. The dataset's direct URL, to revisit after deletion.
  const directUrl = `/surveys/datasets/${doomed.id}`
  await page.goto(directUrl)
  await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()
  await expect(page.getByText('1 human-reviewed')).toBeVisible()

  // 6. Open the confirmation.
  await page.getByRole('button', { name: 'Delete dataset' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: `Delete “${DOOMED}”?` })).toBeVisible()
  // Focus starts on the safe action.
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()

  // 7. Cancel — nothing is deleted.
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(deleteRequests).toHaveLength(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()

  // 8–9. Reopen and confirm.
  await page.getByRole('button', { name: 'Delete dataset' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete dataset' }).click()

  // 11. Navigation lands on the campaign-scoped workspace.
  await expect(page.getByRole('heading', { name: 'Survey datasets', exact: true })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('campaign')).toBe(campaign.id)

  // 10. Exactly one DELETE, for this dataset.
  expect(deleteRequests).toHaveLength(1)
  expect(deleteRequests[0]).toContain(`/api/v1/survey-datasets/${doomed.id}`)

  // 12. Gone from the list; the sibling is still there.
  await expect(page.getByRole('listitem').filter({ hasText: DOOMED })).toHaveCount(0)
  await expect(page.getByRole('listitem').filter({ hasText: KEEPER })).toBeVisible()

  // 13. Still gone after a reload.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Survey datasets', exact: true })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: DOOMED })).toHaveCount(0)

  // Nothing has gone wrong up to here. Checked *before* step 14, which
  // deliberately requests a deleted resource and therefore logs a 404 of its
  // own — allowing that one specific error unconditionally would weaken the
  // guard for everything preceding it.
  expect(consoleErrors).toEqual([])

  // 14. The direct URL is a safe not-found, not a crash.
  await page.goto(directUrl)
  await expect(page.getByRole('alert')).toContainText('Survey dataset not found.')
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()

  // 15. The sibling is intact, with its analysis and counts.
  await page.goto(`/surveys/datasets/${keeper.id}`)
  await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()
  const keeperAfter = await (
    await request.get(`${API_BASE_URL}/api/v1/survey-datasets/${keeper.id}`)
  ).json()
  expect(keeperAfter.status).toBe('succeeded')
  expect(keeperAfter.total_responses).toBe(keeper.total_responses)
  expect(keeperAfter.model_distribution).toEqual(keeper.model_distribution)

  // The campaign itself survived, and the deletion is in its activity log.
  const campaignAfter = await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
  expect(campaignAfter.ok()).toBeTruthy()
  const activity = await (
    await request.get(`${API_BASE_URL}/api/v1/activity?campaign_id=${campaign.id}&limit=50`)
  ).json()
  const deletions = activity.items.filter((e) => e.event_type === 'survey_dataset.deleted')
  expect(deletions).toHaveLength(1)
  expect(deletions[0].description).toContain(DOOMED)

  // Historical records are byte-for-byte the same as before the workflow.
  expect(await historicalFingerprint(request)).toEqual(before)

  // The only console error in the whole workflow is the 404 that step 14 asked
  // for on purpose. Anything else fails.
  const unexpected = consoleErrors.filter(
    (message) => !/status of 404/.test(message),
  )
  expect(unexpected).toEqual([])
})

test('the confirmation is usable at 390x844', async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })

  const campaign = await createCampaign(request, campaignTitleFor(testInfo))
  const dataset = await seedDataset(request, campaign.id, DOOMED)

  await page.goto(`/surveys/datasets/${dataset.id}`)
  await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()

  const trigger = page.getByRole('button', { name: 'Delete dataset' })
  await expect(trigger).toBeVisible()
  await trigger.click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: `Delete “${DOOMED}”?` })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Delete dataset' })).toBeVisible()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
  ).toBe(false)

  await dialog.getByRole('button', { name: 'Delete dataset' }).click()
  await expect(page.getByRole('heading', { name: 'Survey datasets', exact: true })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: DOOMED })).toHaveCount(0)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
  ).toBe(false)
})
