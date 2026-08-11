import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

/**
 * Survey Intelligence end-to-end workflow against the live Docker stack with
 * `SURVEY_ANALYZER_PROVIDER=fake`.
 *
 * Deterministic by construction: the fake analyzer is keyword cues plus a
 * SHA-256 fallback, so the same CSV yields the same labels on every run. No
 * model is downloaded, no network call is made, and no hosted service is
 * contacted. Each `// N.` comment marks one required step so the spec can be
 * checked against that list line by line.
 *
 * Test-data safety: this spec creates its own `E2E-`-prefixed campaign and
 * deletes it at the end, which cascades its datasets and responses away. It
 * never touches a seeded demo campaign or the Phase 3A smoke-test dataset.
 *
 * Every response in the fixture is invented. There are no names, contact
 * details, voter records, or personal information anywhere in it — and the
 * backend stores no respondent identity even if there were.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN_ID = Date.now().toString(36)
const CAMPAIGN_TITLE = `E2E-${RUN_ID} Survey Intelligence Workflow`
const DATASET_NAME = `E2E-${RUN_ID} Synthetic pulse check`

const CSV_PATH = fileURLToPath(
  new URL('./fixtures/synthetic-survey-responses.csv', import.meta.url),
)

/**
 * The fake analyzer's labels for this fixture: two of each, deterministically.
 *
 * Every row carries an explicit cue word from the analyzer's own lists
 * (`safer`/`welcome`, `unclear`/`question`, `frustrating`/`poor`), so the
 * labels come from the documented rule rather than from its SHA-256 fallback.
 * That keeps the expected counts stable and readable, instead of depending on
 * a digest nobody can check by eye.
 */
const EXPECTED = { positive: 2, neutral: 2, negative: 2, total: 6 }

async function createCampaign(request) {
  const campaign = await request.post(`${API_BASE_URL}/api/v1/campaigns`, {
    data: {
      title: CAMPAIGN_TITLE,
      issue_area: 'Public infrastructure & pedestrian safety',
      jurisdiction: 'E2E test jurisdiction (fictional)',
      objective: 'Understand synthetic feedback on three fictional crossings.',
      background: 'Synthetic scenario created by an automated end-to-end test run.',
      proposed_action: 'Review synthetic survey responses for sentiment.',
      key_facts: ['Three crossings identified in this fictional scenario'],
      guardrails: ['No partisan framing; no real respondent data'],
      segments: [],
    },
  })
  expect(campaign.ok()).toBeTruthy()
  return campaign.json()
}

/** Counts straight from the API, so UI assertions are checked against stored rows. */
async function persistedCounts(request, datasetId) {
  const response = await request.get(`${API_BASE_URL}/api/v1/survey-datasets/${datasetId}`)
  expect(response.ok()).toBeTruthy()
  return response.json()
}

test.afterEach(async ({ request }) => {
  const response = await request.get(
    `${API_BASE_URL}/api/v1/campaigns?q=${encodeURIComponent(RUN_ID)}&limit=5`,
  )
  if (!response.ok()) return
  const body = await response.json()
  for (const campaign of body.items) {
    if (campaign.title === CAMPAIGN_TITLE) {
      await request.delete(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
    }
  }
})

test('import, analyze, review, correct, and persist a survey dataset', async ({
  page,
  request,
}) => {
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error)))

  const campaign = await createCampaign(request)

  // Baselines that must not move: no OpenAI request and no Hugging Face
  // inference may happen anywhere in this workflow.
  const studioConfig = await (
    await request.get(`${API_BASE_URL}/api/v1/message-studio/config`)
  ).json()
  expect(studioConfig.provider).toBe('fake')
  const runsBefore = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}/message-runs`)
  ).json()

  // 1. Open Survey Intelligence from the primary navigation.
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Surveys' }).click()
  await expect(page.getByRole('heading', { name: 'Survey Intelligence', level: 1 })).toBeVisible()
  await expect(page.getByText('Deterministic demo analyzer').first()).toBeVisible()

  // 2. Select the synthetic campaign.
  await page.getByLabel('Select a campaign').selectOption({ label: CAMPAIGN_TITLE })
  await expect(page.getByText('No survey datasets yet')).toBeVisible()

  // 3. Import a valid CSV through the visible UI.
  await page.getByRole('button', { name: 'Import CSV' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('1 to 200 non-empty responses, up to 2000 characters each.')).toBeVisible()

  // The dialog opens with focus in the first field, not on the close button —
  // where a space bar would dismiss it instead of typing a space.
  const nameField = dialog.getByLabel(/Dataset name/)
  await expect(nameField).toBeFocused()

  // Typed character by character, not filled. `fill()` sets the value in one
  // assignment and would not have caught the focus bug this guards: every
  // keystroke re-rendered the dialog, and the re-run initial-focus effect
  // threw focus onto the close button after the first character.
  await nameField.pressSequentially(DATASET_NAME, { delay: 5 })
  await expect(nameField).toHaveValue(DATASET_NAME)
  await expect(nameField).toBeFocused()

  await dialog.getByLabel(/CSV file/).setInputFiles(CSV_PATH)
  // Choosing a file must not disturb the name already typed.
  await expect(nameField).toHaveValue(DATASET_NAME)

  await dialog.getByRole('button', { name: 'Import responses' }).click()

  // 4. The dataset is pending, with the imported count stated.
  await expect(page.getByText(`Imported ${EXPECTED.total} responses`)).toBeVisible()
  const card = page.getByRole('listitem').filter({ hasText: DATASET_NAME })
  await expect(card.getByText('Pending')).toBeVisible()
  await expect(card.getByText(`${EXPECTED.total} responses`)).toBeVisible()

  // 5. Analysis did not start on its own.
  const datasets = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}/survey-datasets`)
  ).json()
  const dataset = datasets.items.find((item) => item.name === DATASET_NAME)
  expect(dataset.status).toBe('pending')
  expect(dataset.analyzer_provider).toBeNull()
  expect(dataset.finished_at).toBeNull()
  await expect(card.getByText(/Analyzed by:/)).toHaveCount(0)

  // 6. Start analysis explicitly.
  await card.getByRole('button', { name: /Analyze responses for/ }).click()

  // 7. It reaches a terminal success state.
  await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()
  await expect(page.getByText('Complete', { exact: true })).toBeVisible()
  await expect(page.getByText('Deterministic demo analyzer').first()).toBeVisible()

  // 8. The total response count is what was imported.
  const analysed = await persistedCounts(request, dataset.id)
  expect(analysed.status).toBe('succeeded')
  expect(analysed.total_responses).toBe(EXPECTED.total)
  await expect(page.getByText(`${EXPECTED.total} responses · 0 human-reviewed`)).toBeVisible()

  // 9. The displayed aggregates equal the persisted rows.
  expect(analysed.model_distribution.positive).toBe(EXPECTED.positive)
  expect(analysed.model_distribution.neutral).toBe(EXPECTED.neutral)
  expect(analysed.model_distribution.negative).toBe(EXPECTED.negative)
  const modelPanel = page.getByRole('heading', { name: 'Model result' }).locator('..')
  for (const [label, count] of [
    ['Positive', EXPECTED.positive],
    ['Neutral', EXPECTED.neutral],
    ['Negative', EXPECTED.negative],
  ]) {
    await expect(modelPanel.getByRole('listitem').filter({ hasText: label })).toContainText(
      String(count),
    )
  }
  // Counted from the rows themselves, not just read back from the summary.
  const rowCounts = analysed.responses.reduce((totals, row) => {
    totals[row.model_sentiment] = (totals[row.model_sentiment] ?? 0) + 1
    return totals
  }, {})
  expect(rowCounts).toEqual({
    positive: EXPECTED.positive,
    neutral: EXPECTED.neutral,
    negative: EXPECTED.negative,
  })

  // 10. Filter the responses.
  await page.getByRole('button', { name: `Negative (${EXPECTED.negative})` }).click()
  await expect(page.getByText(/Showing 2 of 2 filtered/)).toBeVisible()
  await expect(page.getByText(/6 total/)).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()

  // 11. Correct one response. Row 3 is the model's `neutral` meeting notice.
  const neutralRow = analysed.responses.find((row) => row.source_row === 3)
  expect(neutralRow.model_sentiment).toBe('neutral')
  const responseCard = page.getByRole('listitem').filter({ hasText: 'Unclear when the meeting' })
  await responseCard.getByRole('button', { name: 'Mark row 3 as Negative' }).click()

  // 12. The model's own label stays visible and unchanged.
  await expect(responseCard.getByText('Human-reviewed')).toBeVisible()
  await expect(responseCard.getByText('Original model result preserved.')).toBeVisible()
  const modelSlot = responseCard.getByText('Model sentiment').locator('..')
  await expect(modelSlot).toContainText('Neutral')
  const corrected = await persistedCounts(request, dataset.id)
  const storedRow = corrected.responses.find((row) => row.id === neutralRow.id)
  expect(storedRow.model_sentiment).toBe('neutral')
  expect(storedRow.model_confidence).toBe(neutralRow.model_confidence)
  expect(storedRow.human_sentiment).toBe('negative')

  // 13. The effective distribution moves; the model distribution does not.
  expect(corrected.model_distribution).toEqual(analysed.model_distribution)
  expect(corrected.effective_distribution.neutral).toBe(EXPECTED.neutral - 1)
  expect(corrected.effective_distribution.negative).toBe(EXPECTED.negative + 1)
  await expect(
    page.getByText(/The two distributions differ because 1 response has been corrected/),
  ).toBeVisible()
  const effectivePanel = page.getByRole('heading', { name: 'Effective result' }).first().locator('..')
  await expect(
    effectivePanel.getByRole('listitem').filter({ hasText: 'Negative' }),
  ).toContainText(String(EXPECTED.negative + 1))

  // 14. Reload the page.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()

  // 15. The correction survived.
  const afterReload = page.getByRole('listitem').filter({ hasText: 'Unclear when the meeting' })
  await expect(afterReload.getByText('Human-reviewed')).toBeVisible()
  await expect(afterReload.getByText('Original model result preserved.')).toBeVisible()
  await expect(page.getByText(`${EXPECTED.total} responses · 1 human-reviewed`)).toBeVisible()

  // 16. Clear the correction.
  await afterReload.getByRole('button', { name: 'Clear the correction on row 3' }).click()

  // 17. The effective distribution returns to the model distribution.
  await expect(page.getByText(/No corrections yet,/)).toBeVisible()
  const cleared = await persistedCounts(request, dataset.id)
  expect(cleared.effective_distribution).toEqual(cleared.model_distribution)
  expect(cleared.model_distribution).toEqual(analysed.model_distribution)
  expect(cleared.corrected_count).toBe(0)

  // 18. The dataset appears in its campaign's list.
  await page.getByRole('link', { name: 'Survey Intelligence' }).click()
  await expect(page.getByRole('heading', { name: 'Survey datasets', exact: true })).toBeVisible()
  const listed = page.getByRole('listitem').filter({ hasText: DATASET_NAME })
  await expect(listed).toBeVisible()
  await expect(listed.getByText('Complete', { exact: true })).toBeVisible()
  await expect(listed.getByText(/Deterministic demo analyzer/)).toBeVisible()

  // 19. No console errors anywhere in the workflow.
  expect(consoleErrors).toEqual([])

  // 20. No horizontal overflow at either required viewport.
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto(`/surveys/datasets/${dataset.id}`)
    await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()
    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    )
    expect(overflows, `horizontal overflow at ${viewport.width}px`).toBe(false)
    // The mobile view must carry real content, not just a header.
    await expect(
      page.getByText('Unclear when the meeting at the community centre will be scheduled.'),
    ).toBeVisible()
  }

  // Nothing reached a hosted model: no Message Studio run was created, and the
  // dataset was analysed by the deterministic analyzer, not a transformer.
  const runsAfter = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}/message-runs`)
  ).json()
  expect(runsAfter.total).toBe(runsBefore.total)
  expect(cleared.analyzer_provider).toBe('fake')
  expect(cleared.analyzer_model).not.toContain('roberta')
  const surveyConfig = await (await request.get(`${API_BASE_URL}/api/v1/survey/config`)).json()
  expect(surveyConfig.provider).toBe('fake')
  expect(surveyConfig.is_local_model).toBe(false)
})
