import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

/**
 * The public demo, exercised against the real production containers.
 *
 * Nothing here fakes demo mode. The backend is running with
 * `PUBLIC_DEMO_MODE=true`, both providers `fake`, against a throwaway
 * database, and the frontend is a real Vite build served by Caddy — so what
 * these tests observe is what a visitor would.
 *
 * Two properties are under test. The seeded showcase must be completely
 * browsable and completely immutable, in the UI *and* at the API. And a
 * visitor must be able to do everything the product does, on records of their
 * own, without touching the showcase.
 */

const API = process.env.PUBLIC_DEMO_API_URL || 'http://localhost:8099'
const RUN_ID = `pd-${Date.now().toString(36)}`
const VISITOR_CAMPAIGN = `E2E-${RUN_ID} Visitor campaign`

const CSV_PATH = fileURLToPath(
  new URL('../e2e/fixtures/synthetic-survey-responses.csv', import.meta.url),
)

/** The seeded showcase, found by its authoritative `protection` field. */
async function showcase(request) {
  const response = await request.get(`${API}/api/v1/campaigns?limit=100`)
  expect(response.ok()).toBeTruthy()
  const { items } = await response.json()
  const found = items.find((campaign) => campaign.protection === 'showcase')
  expect(found, 'the showcase seed must be present').toBeTruthy()
  return found
}

/** Fail the test on any console error or unhandled page error. */
function watchForErrors(page) {
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  return errors
}

/** Record every mutating request the browser makes. */
function watchMutations(page) {
  const mutations = []
  page.on('request', (request) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
      mutations.push(`${request.method()} ${new URL(request.url()).pathname}`)
    }
  })
  return mutations
}

async function noOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
}

test.describe('protected showcase', () => {
  test('its message run is fully readable and offers no mutation control', async ({
    page,
    request,
  }) => {
    const errors = watchForErrors(page)
    const mutations = watchMutations(page)
    const campaign = await showcase(request)

    const runs = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/message-runs?limit=5`)
    ).json()
    expect(runs.items.length, 'the showcase seed must include a message run').toBeGreaterThan(0)
    const run = runs.items[0]

    await page.goto(`/messages/runs/${run.id}`)
    await expect(page.getByRole('heading', { name: campaign.title, level: 1 })).toBeVisible()

    // The whole record reads: workflow, drafts, critique, claim scan, provenance.
    await expect(page.getByText('Bounded AI workflow')).toBeVisible()
    await expect(page.locator('article')).toHaveCount(run.variant_count)
    const first = page.locator('article').first()
    await first.getByText('AI critique').click()
    await expect(first.getByText('Model assessment')).toBeVisible()
    await first.getByText('Generation and revision trace').click()
    await expect(first.getByRole('heading', { name: /Original AI draft/ })).toBeVisible()
    await page.getByText('Technical provenance').click()
    await expect(page.getByText('Prompt version')).toBeVisible()

    // No mutation control of any kind is rendered.
    await expect(page.getByText(/Reviewing these variants is unavailable/)).toBeVisible()
    for (const name of [/^Approve$/, /^Reject$/, /^Edit$/, /Retry run/, /delete/i]) {
      await expect(page.getByRole('button', { name })).toHaveCount(0)
    }

    expect(mutations, 'browsing a run must send no mutation').toEqual([])
    expect(errors).toEqual([])
    expect(await noOverflow(page)).toBe(false)
  })

  test('refuses review and retry on the showcase run, leaving it unchanged', async ({ request }) => {
    const campaign = await showcase(request)
    const runs = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/message-runs?limit=5`)
    ).json()
    const run = runs.items[0]
    const before = await (await request.get(`${API}/api/v1/message-runs/${run.id}`)).json()
    const variant = before.variants[0]

    // Every supported review action is refused server-side.
    for (const body of [
      { action: 'approve' },
      { action: 'reject' },
      {
        action: 'edit',
        human_edited_text: 'A synthetic replacement long enough to satisfy the length rule here.',
      },
    ]) {
      const response = await request.patch(
        `${API}/api/v1/message-runs/${run.id}/variants/${variant.id}`,
        { data: body },
      )
      expect(response.status(), `review ${body.action} must be refused`).toBe(403)
    }

    // Retry is refused too, and no child run is created.
    const retry = await request.post(`${API}/api/v1/message-runs/${run.id}/retry`)
    expect([403, 409]).toContain(retry.status())

    const after = await (await request.get(`${API}/api/v1/message-runs/${run.id}`)).json()
    expect(after.status).toBe(before.status)
    expect(after.updated_at).toBe(before.updated_at)
    expect(after.variants.map((v) => v.review_status)).toEqual(
      before.variants.map((v) => v.review_status),
    )
    expect(after.variants.map((v) => v.human_edited_text)).toEqual(
      before.variants.map((v) => v.human_edited_text),
    )

    const runsAfter = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/message-runs?limit=10`)
    ).json()
    expect(runsAfter.items).toHaveLength(runs.items.length)
  })

  test('is fully browsable and sends no mutation while being browsed', async ({
    page,
    request,
  }) => {
    const errors = watchForErrors(page)
    const mutations = watchMutations(page)
    const campaign = await showcase(request)

    const runs = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/message-runs?limit=5`)
    ).json()
    const datasets = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/survey-datasets?limit=5`)
    ).json()
    const run = runs.items.find((item) => item.status === 'succeeded')
    const dataset = datasets.items.find((item) => item.status === 'succeeded')
    expect(run, 'the showcase must include a completed run').toBeTruthy()
    expect(dataset, 'the showcase must include an analysed dataset').toBeTruthy()

    // 1. Root, and the synthetic-demo notice.
    await page.goto('/')
    const banner = page.getByRole('note').first()
    await expect(banner).toContainText('Synthetic demo')
    await expect(banner).toContainText('deterministic demo output')
    await expect(banner).toContainText('no hosted model is called')

    // 2. Campaign detail: read-only, browsable, no edit controls.
    await page.goto(`/campaigns/${campaign.id}`)
    await expect(page.getByRole('heading', { name: campaign.title })).toBeVisible()
    await expect(page.getByText('Showcase · read-only')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Add segment/ })).toHaveCount(0)
    // The audience is still fully readable.
    await expect(page.getByRole('heading', { name: /Audience segments/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0)

    // 3. Message Studio: explained, not merely disabled.
    await page.goto(`/messages?campaign=${campaign.id}`)
    await expect(page.getByText(/Generating messages is unavailable/)).toBeVisible()
    await expect(page.getByRole('button', { name: /^Generate/ })).toHaveCount(0)

    // 4. Run trace: readable, unreviewable.
    await page.goto(`/messages/runs/${run.id}`)
    await expect(page.getByText(/Reviewing these variants is unavailable/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(0)

    // 5. Survey workspace: no import.
    await page.goto(`/surveys?campaign=${campaign.id}`)
    await expect(page.getByText(/Importing is unavailable/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Import CSV' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Survey datasets', exact: true })).toBeVisible()

    // 6. Dataset detail (a deep URL loaded directly): analytics readable,
    //    corrections and deletion absent.
    await page.goto(`/surveys/datasets/${dataset.id}`)
    await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()
    await expect(page.getByText(/Editing this dataset is unavailable/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete dataset' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Mark row/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Clear the correction/ })).toHaveCount(0)
    // Reading the results is the point of the showcase, so filters stay.
    await expect(page.getByRole('button', { name: 'All', exact: true })).toBeVisible()

    // 7. Activity is readable.
    await page.goto('/activity')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    // Browsing the entire showcase issued no mutating request at all.
    expect(mutations, 'browsing must not mutate').toEqual([])
    expect(errors).toEqual([])
  })

  test('refuses direct API mutations and leaves the records unchanged', async ({ request }) => {
    const campaign = await showcase(request)
    const before = await (await request.get(`${API}/api/v1/campaigns/${campaign.id}`)).json()
    const datasets = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/survey-datasets?limit=5`)
    ).json()
    const dataset = datasets.items[0]
    const detail = await (
      await request.get(`${API}/api/v1/survey-datasets/${dataset.id}`)
    ).json()
    const responseId = detail.responses[0].id

    // The UI hides these controls; the backend refuses them regardless, which
    // is the property that actually matters.
    const attempts = {
      'campaign update': await request.patch(`${API}/api/v1/campaigns/${campaign.id}`, {
        data: { title: 'renamed by a direct API call' },
      }),
      'campaign delete': await request.delete(`${API}/api/v1/campaigns/${campaign.id}`),
      'segment create': await request.post(`${API}/api/v1/campaigns/${campaign.id}/segments`, {
        data: {
          name: 'injected',
          perspective: 'A segment a visitor tried to add directly.',
          priorities: [],
          concerns: [],
          information_needs: [],
        },
      }),
      'survey import': await request.post(
        `${API}/api/v1/campaigns/${campaign.id}/survey-datasets`,
        {
          multipart: {
            name: 'injected dataset',
            file: {
              name: 'x.csv',
              mimeType: 'text/csv',
              buffer: readFileSync(CSV_PATH),
            },
          },
        },
      ),
      'sentiment correction': await request.put(
        `${API}/api/v1/survey-datasets/${dataset.id}/responses/${responseId}/sentiment`,
        { data: { sentiment: 'negative' } },
      ),
      'correction clearing': await request.delete(
        `${API}/api/v1/survey-datasets/${dataset.id}/responses/${responseId}/sentiment`,
      ),
      'dataset delete': await request.delete(`${API}/api/v1/survey-datasets/${dataset.id}`),
    }

    for (const [label, response] of Object.entries(attempts)) {
      expect(response.status(), `${label} must be refused`).toBe(403)
      const body = await response.json()
      expect(body.detail).toContain('read-only showcase')
    }

    // Nothing moved.
    const after = await (await request.get(`${API}/api/v1/campaigns/${campaign.id}`)).json()
    expect(after.title).toBe(before.title)
    expect(after.segments.length).toBe(before.segments.length)
    const datasetAfter = await (
      await request.get(`${API}/api/v1/survey-datasets/${dataset.id}`)
    ).json()
    expect(datasetAfter.model_distribution).toEqual(detail.model_distribution)
    expect(datasetAfter.effective_distribution).toEqual(detail.effective_distribution)
    expect(datasetAfter.corrected_count).toBe(detail.corrected_count)
  })

  test('is read-only on a phone too, with the explanation visible', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const campaign = await showcase(request)
    const datasets = await (
      await request.get(`${API}/api/v1/campaigns/${campaign.id}/survey-datasets?limit=5`)
    ).json()

    await page.goto(`/campaigns/${campaign.id}`)
    await expect(page.getByText('Showcase · read-only')).toBeVisible()
    expect(await noOverflow(page)).toBe(false)

    // The explanation must be readable text a phone user can actually reach,
    // not a `title` tooltip — a touch device has no hover. Being below the
    // fold is fine; being unreachable is not, so it is scrolled to and then
    // required to be on screen.
    await page.goto(`/surveys/datasets/${datasets.items[0].id}`)
    const notice = page.getByText(/Editing this dataset is unavailable/)
    await expect(notice).toBeVisible()
    await notice.scrollIntoViewIfNeeded()
    await expect(notice).toBeInViewport()
    expect(await noOverflow(page)).toBe(false)
  })
})

test.describe('temporary visitor workflow', () => {
  test.afterEach(async ({ request }) => {
    const response = await request.get(
      `${API}/api/v1/campaigns?q=${encodeURIComponent(RUN_ID)}&limit=10`,
    )
    if (!response.ok()) return
    const { items } = await response.json()
    for (const campaign of items) {
      if (campaign.title === VISITOR_CAMPAIGN) {
        await request.delete(`${API}/api/v1/campaigns/${campaign.id}`)
      }
    }
  })

  test('a visitor can use every feature on records of their own', async ({ page, request }) => {
    const errors = watchForErrors(page)
    const before = await showcase(request)

    // 1. A visitor campaign, created through the API so the UI journey starts
    //    where the interesting behaviour is.
    const created = await request.post(`${API}/api/v1/campaigns`, {
      data: {
        title: VISITOR_CAMPAIGN,
        issue_area: 'Public infrastructure',
        jurisdiction: 'E2E jurisdiction (fictional)',
        objective: 'Exercise the public demo as an ordinary visitor would.',
        background: 'Synthetic campaign created by an automated public-demo test.',
        proposed_action: 'Generate messages and analyse a synthetic survey, then clean up.',
        key_facts: [],
        guardrails: [],
        segments: [
          {
            name: 'Synthetic commuters',
            perspective: 'Synthetic perspective for a public-demo test.',
            priorities: [],
            concerns: [],
            information_needs: [],
          },
        ],
      },
    })
    expect(created.ok()).toBeTruthy()
    const campaign = await created.json()
    // Created in demo mode, so it is marked as visitor data — a positive
    // marker, which is what makes cleanup safe.
    expect(campaign.protection).toBe('visitor')

    // 2. A visitor campaign keeps its controls.
    await page.goto(`/campaigns/${campaign.id}`)
    await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Add segment/ })).toBeVisible()
    await expect(page.getByText('Showcase · read-only')).toHaveCount(0)

    // 3. Fake message generation, through the UI.
    await page.goto(`/messages?campaign=${campaign.id}`)
    await page.getByRole('checkbox').first().check()
    await page.getByRole('button', { name: /^Generate/ }).click()
    // The run trace's heading is the campaign title, carried in the run's
    // frozen snapshot.
    await expect(page).toHaveURL(/\/messages\/runs\//, { timeout: 30_000 })
    await expect(page.getByRole('heading', { name: VISITOR_CAMPAIGN })).toBeVisible()
    // 4. And the variants are reviewable here.
    const approve = page.getByRole('button', { name: 'Approve' }).first()
    await expect(approve).toBeVisible()
    await approve.click()
    await expect(page.getByRole('button', { name: 'Approved' }).first()).toBeVisible()

    // 5. Survey import and fake analysis, through the UI.
    await page.goto(`/surveys?campaign=${campaign.id}`)
    await page.getByRole('button', { name: 'Import CSV' }).first().click()
    const dialog = page.getByRole('dialog')
    const nameField = dialog.getByLabel(/Dataset name/)
    await expect(nameField).toBeFocused()
    // Character by character: the Phase 3C focus regression must still hold
    // under the production build.
    await nameField.pressSequentially(`${RUN_ID} dataset`, { delay: 5 })
    await expect(nameField).toHaveValue(`${RUN_ID} dataset`)
    await expect(nameField).toBeFocused()
    await dialog.getByLabel(/CSV file/).setInputFiles(CSV_PATH)
    await dialog.getByRole('button', { name: 'Import responses' }).click()

    await expect(page.getByText(/Imported 6 responses/)).toBeVisible()
    const card = page.getByRole('listitem').filter({ hasText: `${RUN_ID} dataset` })
    await expect(card.getByText('Pending')).toBeVisible()
    await card.getByRole('button', { name: /Analyze responses for/ }).click()
    await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()

    const datasetUrl = page.url()
    const datasetId = datasetUrl.split('/').pop()

    // 6. A human correction, then a change of mind, then a clear.
    const row = page.getByRole('listitem').filter({ hasText: 'Unclear when the meeting' })
    await row.getByRole('button', { name: /^Mark row \d+ as Negative$/ }).click()
    await expect(row.getByText('Human-reviewed')).toBeVisible()
    await expect(row.getByText('Original model result preserved.')).toBeVisible()

    // 7. Persistence across a reload.
    await page.reload()
    const reloaded = page.getByRole('listitem').filter({ hasText: 'Unclear when the meeting' })
    await expect(reloaded.getByText('Human-reviewed')).toBeVisible()

    await reloaded.getByRole('button', { name: /Clear the correction/ }).click()
    await expect(page.getByText(/No corrections yet,/)).toBeVisible()

    // 8. Delete the dataset — exactly one request.
    const mutations = watchMutations(page)
    await page.getByRole('button', { name: 'Delete dataset' }).click()
    const confirm = page.getByRole('dialog')
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await confirm.getByRole('button', { name: 'Delete dataset' }).click()
    await expect(page.getByRole('heading', { name: 'Survey datasets', exact: true }).first()).toBeVisible()
    expect(mutations.filter((entry) => entry.startsWith('DELETE'))).toHaveLength(1)

    // 9. Its direct URL is a safe not-found.
    await page.goto(`/surveys/datasets/${datasetId}`)
    await expect(page.getByRole('alert')).toContainText('Survey dataset not found.')

    // 10. The showcase is untouched throughout.
    const after = await showcase(request)
    expect(after.id).toBe(before.id)
    expect(after.title).toBe(before.title)
    expect(after.protection).toBe('showcase')

    expect(errors.filter((message) => !/status of 404/.test(message))).toEqual([])
  })

  test('the visitor journey works on a phone', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const errors = watchForErrors(page)

    const created = await request.post(`${API}/api/v1/campaigns`, {
      data: {
        title: VISITOR_CAMPAIGN,
        issue_area: 'Public infrastructure',
        jurisdiction: 'E2E jurisdiction (fictional)',
        objective: 'Exercise the public demo on a small viewport.',
        background: 'Synthetic campaign created by an automated public-demo test.',
        proposed_action: 'Import a synthetic survey and analyse it, then clean up.',
        key_facts: [],
        guardrails: [],
        segments: [],
      },
    })
    const campaign = await created.json()

    await page.goto(`/surveys?campaign=${campaign.id}`)
    await page.getByRole('button', { name: 'Import CSV' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/Dataset name/).pressSequentially(`${RUN_ID} mobile`, { delay: 5 })
    await dialog.getByLabel(/CSV file/).setInputFiles(CSV_PATH)
    await dialog.getByRole('button', { name: 'Import responses' }).click()

    const card = page.getByRole('listitem').filter({ hasText: `${RUN_ID} mobile` })
    await card.getByRole('button', { name: /Analyze responses for/ }).click()
    await expect(page.getByRole('heading', { name: 'Sentiment distribution' })).toBeVisible()

    expect(await noOverflow(page)).toBe(false)
    await expect(page.getByRole('button', { name: 'Delete dataset' })).toBeVisible()
    expect(errors).toEqual([])
  })
})
