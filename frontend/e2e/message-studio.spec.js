import { expect, test } from '@playwright/test'

/**
 * Message Studio end-to-end workflow against the live Docker stack with
 * `LLM_PROVIDER=fake`.
 *
 * Deterministic by construction: the fake provider makes no network call and
 * no paid model is ever contacted. Each `// N.` comment marks one required
 * step so the spec can be checked against that list line by line.
 *
 * Test-data safety: this spec creates its own `E2E-`-prefixed campaign and
 * deletes it at the end, which cascades its runs and variants away. It never
 * touches either seeded demo campaign.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN_ID = Date.now().toString(36)
const CAMPAIGN_TITLE = `E2E-${RUN_ID} Message Studio Workflow`
const SEGMENT_A = `E2E-${RUN_ID} Weekday Commuters`
const SEGMENT_B = `E2E-${RUN_ID} Neighbourhood Volunteers`

const EDITED_TEXT =
  'A human rewrote this candidate to be plainer and entirely synthetic, with no figure that is absent from the stored brief.'

/** Created via the API so the UI journey starts at the Message Studio itself. */
async function createCampaign(request) {
  const campaign = await request.post(`${API_BASE_URL}/api/v1/campaigns`, {
    data: {
      title: CAMPAIGN_TITLE,
      issue_area: 'Public infrastructure & pedestrian safety',
      jurisdiction: 'E2E test jurisdiction (fictional)',
      objective: 'Improve three synthetic crossings within one fictional budget cycle.',
      background:
        'Synthetic scenario created by an automated end-to-end test run; not a real campaign.',
      proposed_action:
        'Propose a phased crosswalk upgrade coordinated with a fictional public works office.',
      key_facts: ['Three crossings identified in this fictional scenario'],
      guardrails: ['No partisan framing; no real incident data'],
      segments: [
        {
          name: SEGMENT_A,
          perspective: 'Synthetic perspective: travels the corridor on weekday mornings.',
          priorities: ['Predictable crossing times'],
          concerns: ['Unmarked crossings at peak hours'],
          information_needs: [],
        },
        {
          name: SEGMENT_B,
          perspective: 'Synthetic perspective: helps coordinate safe walking routes locally.',
          priorities: ['Clear signage'],
          concerns: ['Inconsistent signal timing'],
          information_needs: [],
        },
      ],
    },
  })
  expect(campaign.ok()).toBeTruthy()
  return campaign.json()
}

test.afterEach(async ({ request }) => {
  // Safety net only — step 20 deletes through the API already. Exact title
  // match, never a wildcard, so a seeded campaign can never be caught.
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

test('generate, critique, revise, review, and persist a bounded message run', async ({
  page,
  request,
}) => {
  // 1. An isolated campaign with two synthetic segments.
  const campaign = await createCampaign(request)
  expect(campaign.segments).toHaveLength(2)

  // 2. Open Message Studio through the campaign-detail call to action.
  await page.goto(`/campaigns/${campaign.id}`)
  await expect(page.getByRole('heading', { name: CAMPAIGN_TITLE, level: 1 })).toBeVisible()
  await page.getByRole('link', { name: 'Open Message Studio' }).click()

  // 3. The campaign query parameter preselects the campaign.
  await expect(page).toHaveURL(new RegExp(`/messages\\?campaign=${campaign.id}$`))
  await expect(page.getByLabel('Select a campaign')).toHaveValue(campaign.id)
  await expect(page.getByText('Deterministic AI demo')).toBeVisible()

  // 4. Two segments, two variants each.
  await page.getByLabel(new RegExp(SEGMENT_A)).check()
  await page.getByLabel(new RegExp(SEGMENT_B)).check()
  await page.getByLabel('Variants per segment').selectOption('2')
  await expect(page.getByText('4 variants')).toBeVisible()

  // 5. Submit one run.
  await page.getByRole('button', { name: /Generate and evaluate/ }).click()

  // 6. The run succeeded.
  await expect(page).toHaveURL(/\/messages\/runs\/[0-9a-f-]{36}$/, { timeout: 30_000 })
  await expect(page.getByText('Succeeded')).toBeVisible()

  // 7. Four variants.
  await expect(page.getByRole('heading', { name: /^Variant [12]$/ })).toHaveCount(4)

  // 8. Exactly three provider calls — the bound, recorded in the run's
  //    technical provenance, which is collapsed by default.
  await page.getByText('Technical provenance').click()
  await expect(page.getByText('3 of 3 maximum')).toBeVisible()

  const variantCards = page.locator('article')

  // 9. At least one clean critiqued variant (no revision needed).
  const critiqued = variantCards.filter({ hasText: 'Critiqued' })
  await expect(critiqued.first()).toBeVisible()

  // 10. At least one revised variant.
  const revised = variantCards.filter({ hasText: 'Revised' })
  await expect(revised.first()).toBeVisible()

  // 11 & 12. The deterministic finding, and both texts, in the trace
  //          disclosure. Tabs were replaced by native <details> in Phase 6A:
  //          the previous tablist used ordinary buttons with no arrow-key
  //          navigation, so it announced a role it did not implement.
  // Targeted by the flagged-scan chip rather than by "Revised": a flagged
  // original scan is exactly what triggers the revision, so this is the card
  // whose trace must carry the finding.
  const revisedCard = variantCards.filter({ hasText: 'Claim scan flagged' }).first()
  await expect(revisedCard).toBeVisible()
  await revisedCard.getByText('Generation and revision trace').click()
  await expect(
    revisedCard.getByText('Values absent from the stored brief were detected'),
  ).toBeVisible()
  await expect(revisedCard.getByRole('heading', { name: 'Original AI draft' })).toBeVisible()
  await expect(revisedCard.getByRole('heading', { name: 'After the bounded revision' })).toBeVisible()
  await expect(revisedCard.getByText(/Revision requested:/)).toBeVisible()

  // Seven critique dimensions are all present.
  await revisedCard.getByText('AI critique').click()
  for (const dimension of [
    'Grounding',
    'Clarity',
    'Specificity',
    'Segment relevance',
    'Tone & channel fit',
    'Unsupported-claim risk',
    'Safety & manipulation risk',
  ]) {
    await expect(revisedCard.getByText(dimension, { exact: true })).toBeVisible()
  }

  const cardOne = variantCards.nth(0)
  const cardTwo = variantCards.nth(1)
  const cardThree = variantCards.nth(2)

  // 13. Approve one variant.
  await cardOne.getByRole('button', { name: 'Approve' }).click()
  // The footer summary is unambiguous; "Approved" alone also matches the chip
  // and the button label.
  await expect(cardOne.getByText('You marked this approved')).toBeVisible()

  // 14. Edit another; it returns to awaiting review.
  await cardTwo.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Message text').fill(EDITED_TEXT)
  await dialog.getByRole('button', { name: 'Save edit' }).click()
  await expect(dialog).toBeHidden()
  await expect(cardTwo.getByText('Human edited')).toBeVisible()
  await expect(cardTwo.getByText('Awaiting your decision')).toBeVisible()

  // 15. Re-approve the edited variant.
  await cardTwo.getByRole('button', { name: 'Approve' }).click()
  await expect(cardTwo.getByText('You marked this approved')).toBeVisible()

  // 16. Reject another.
  await cardThree.getByRole('button', { name: 'Reject' }).click()
  await expect(cardThree.getByText('You marked this rejected')).toBeVisible()

  // 17. Reload: every decision and the AI trace persist.
  await page.reload()
  await expect(page.getByText('Succeeded')).toBeVisible()
  await expect(variantCards.nth(0).getByText('You marked this approved')).toBeVisible()
  await expect(variantCards.nth(1).getByText('Human edited')).toBeVisible()
  await expect(variantCards.nth(1).getByText('You marked this approved')).toBeVisible()
  await expect(variantCards.nth(2).getByText('You marked this rejected')).toBeVisible()
  // The AI original survived the human edit.
  await variantCards.nth(1).getByText('Generation and revision trace').click()
  await expect(variantCards.nth(1).getByRole('heading', { name: 'Original AI draft' })).toBeVisible()
  await expect(variantCards.nth(1).getByRole('heading', { name: 'Your edited text' })).toBeVisible()

  // 18. Activity records the run and the human decisions, without content.
  await page.goto('/activity')
  await expect(page.getByText('Message run started').first()).toBeVisible()
  await expect(page.getByText('Message run completed').first()).toBeVisible()
  await expect(page.getByText('Message variant approved').first()).toBeVisible()
  await expect(page.getByText('Message variant rejected').first()).toBeVisible()
  await expect(page.getByText('Message variant edited').first()).toBeVisible()
  // Message text must never appear in an activity description.
  await expect(page.getByText(EDITED_TEXT)).toHaveCount(0)

  // 19. The studio is usable at a mobile viewport.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/messages?campaign=${campaign.id}`)
  await expect(page.getByRole('heading', { name: 'Message Studio', level: 1 })).toBeVisible()
  await expect(page.getByText('Recent runs')).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  // 20. Delete the isolated campaign; its run and variants cascade away.
  const deleted = await request.delete(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
  expect(deleted.status()).toBe(204)
  const gone = await request.get(`${API_BASE_URL}/api/v1/campaigns/${campaign.id}`)
  expect(gone.status()).toBe(404)
})
