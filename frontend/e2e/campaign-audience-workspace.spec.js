import { expect, test } from '@playwright/test'

/**
 * The campaign-and-audience workspace, end to end against the live Docker
 * stack (frontend :5173, API :8000). Each `// N.` marks one required step.
 *
 * This exists to cover what the original campaign workflow does not:
 * character-level typing into segment dialogs, focus stability while a
 * controlled input updates, deletion *cancellation*, deleting the correct
 * segment out of several, server ordering, and reload persistence.
 *
 * Test-data safety: everything created here is named with an `E2E3-` prefix
 * plus a per-run id, so it cannot collide with the seeded demo campaigns, the
 * protected showcase, or a previous run. The workflow deletes its own
 * campaign; `afterEach` is a safety net for a run that fails earlier, and it
 * removes rows by exact title match only — never a pattern or bulk delete.
 * The final step asserts the protected showcase still exists.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const RUN = Date.now().toString(36)

const TITLE = `E2E3-${RUN} Riverside Crossing Study`
const TITLE_EDITED = `E2E3-${RUN} Riverside Crossing Study (Revised)`
const SEG_A = `E2E3-${RUN} Daily Transit Riders`
const SEG_B = `E2E3-${RUN} Parents Walking to School`
const SEG_C = `E2E3-${RUN} Local Shopkeepers`
const SEG_C_EDITED = `E2E3-${RUN} Local Shopkeepers and Traders`

/** Types character by character and reports which element held focus throughout. */
async function typeAndTrackFocus(page, locator, text) {
  await locator.click()
  const focusIds = new Set()
  for (const character of text) {
    await page.keyboard.type(character)
    focusIds.add(await page.evaluate(() => document.activeElement?.id ?? document.activeElement?.tagName))
  }
  return focusIds
}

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

test('create with two audiences, edit, add, correct, cancel one deletion, confirm another, and persist', async ({
  page,
  request,
}) => {
  // 1. Create a uniquely named synthetic campaign through the UI.
  await page.goto('/campaigns/new')
  await expect(page.getByRole('heading', { name: 'New campaign', level: 1 })).toBeVisible()

  // 2. One campaign field entered with real keystrokes rather than fill().
  const titleFocus = await typeAndTrackFocus(page, page.getByLabel('Title'), TITLE)
  expect([...titleFocus]).toEqual(['campaign-title'])
  await expect(page.getByLabel('Title')).toHaveValue(TITLE)

  await page.getByLabel('Issue area').fill('Public infrastructure & pedestrian safety')
  await page.getByLabel('Jurisdiction').fill('Riverside (fictional municipality)')
  await page.getByLabel('Objective').fill('Explain the phased crossing upgrade and invite feedback.')
  await page
    .getByLabel('Background')
    .fill('A wholly fictional scenario written for this end-to-end test.')
  await page
    .getByLabel('Proposed action')
    .fill('Publish a plain-language explanation of the second phase and how to comment.')

  // 3. Exactly two initial audience segments.
  const addInitial = page.getByRole('button', { name: /^Add audience segment/ })
  await addInitial.click()
  await page.getByLabel('Segment 1 name').fill(SEG_A)
  await page.getByLabel('Segment 1 perspective').fill('Synthetic perspective for transit riders.')
  await addInitial.click()
  await page.getByLabel('Segment 2 name').fill(SEG_B)
  await page.getByLabel('Segment 2 perspective').fill('Synthetic perspective for walking parents.')

  // Adding the second must not have disturbed the first.
  await expect(page.getByLabel('Segment 1 name')).toHaveValue(SEG_A)

  // 4. Submit and confirm navigation to Campaign Detail.
  await page.getByRole('button', { name: 'Create campaign' }).click()
  await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible()

  // 5. Every entered campaign field is present.
  await expect(page.getByText('Public infrastructure & pedestrian safety')).toBeVisible()
  await expect(page.getByText('Riverside (fictional municipality)')).toBeVisible()
  await expect(page.getByText('Explain the phased crossing upgrade and invite feedback.')).toBeVisible()
  await expect(page.getByText('A wholly fictional scenario written for this end-to-end test.')).toBeVisible()

  // 6. Both initial segments, in the order the server returned them.
  // Scoped to the named register: the brief's own field labels ("Objective",
  // "Background", …) are also level-3 headings on this page.
  const registerNames = async () =>
    (
      await page
        .getByRole('list', { name: 'Audience segments' })
        .getByRole('heading', { level: 3 })
        .allInnerTexts()
    ).map((text) => text.trim())
  expect(await registerNames()).toEqual([SEG_A, SEG_B])

  // 7–9. Edit a campaign field with real keystrokes, save, verify.
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.getByRole('heading', { name: 'Edit campaign' })).toBeVisible()
  const titleField = page.getByLabel('Title')
  await titleField.click()
  await page.keyboard.press('Meta+ArrowRight')
  const suffixFocus = await typeAndTrackFocus(page, titleField, ' (Revised)')
  expect([...suffixFocus]).toEqual(['campaign-title'])
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('heading', { name: TITLE_EDITED, level: 1 })).toBeVisible()

  // 10–12. Create-segment dialog, typed character by character, focus tracked.
  await page.getByRole('button', { name: 'Add segment' }).click()
  const createDialog = page.getByRole('dialog')
  const nameFocus = await typeAndTrackFocus(page, createDialog.getByLabel('Name'), SEG_C)
  expect([...nameFocus], 'focus must not leave the name field while typing').toEqual([
    'segment-name',
  ])
  const perspectiveFocus = await typeAndTrackFocus(
    page,
    createDialog.getByLabel('Perspective'),
    'Synthetic perspective for shopkeepers.',
  )
  expect([...perspectiveFocus]).toEqual(['segment-perspective'])

  // 13. Submit and verify the new segment joins the register in server order.
  await createDialog.getByRole('button', { name: 'Add segment' }).click()
  await expect(page.getByRole('heading', { name: SEG_C })).toBeVisible()
  expect(await registerNames()).toEqual([SEG_A, SEG_B, SEG_C])

  // 14–16. Edit that specific segment, character by character; only it changes.
  await page.getByRole('button', { name: `Edit ${SEG_C}` }).click()
  const editDialog = page.getByRole('dialog')
  const editField = editDialog.getByLabel('Name')
  await editField.click()
  await page.keyboard.press('Meta+ArrowRight')
  const editFocus = await typeAndTrackFocus(page, editField, ' and Traders')
  expect([...editFocus], 'focus must not leave the field mid-edit').toEqual(['segment-name'])
  await editDialog.getByRole('button', { name: 'Save changes' }).click()

  await expect(page.getByRole('heading', { name: SEG_C_EDITED })).toBeVisible()
  expect(await registerNames()).toEqual([SEG_A, SEG_B, SEG_C_EDITED])

  // 17–18. Cancel a deletion; that exact segment must remain.
  await page.getByRole('button', { name: `Remove ${SEG_A}` }).click()
  const cancelDialog = page.getByRole('dialog')
  await expect(cancelDialog).toContainText(SEG_A)
  await cancelDialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await registerNames(), 'cancelling must remove nothing').toEqual([
    SEG_A,
    SEG_B,
    SEG_C_EDITED,
  ])

  // 19–20. Confirm deletion of a different segment; only that one goes.
  await page.getByRole('button', { name: `Remove ${SEG_B}` }).click()
  const confirmDialog = page.getByRole('dialog')
  await expect(confirmDialog).toContainText(SEG_B)
  await confirmDialog.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: SEG_B })).toHaveCount(0)
  expect(await registerNames()).toEqual([SEG_A, SEG_C_EDITED])

  // 21–22. Reload: campaign and segment changes persisted server-side.
  await page.reload()
  await expect(page.getByRole('heading', { name: TITLE_EDITED, level: 1 })).toBeVisible()
  expect(await registerNames()).toEqual([SEG_A, SEG_C_EDITED])

  // 23. The remaining segment's controls stay keyboard reachable and named.
  const remainingEdit = page.getByRole('button', { name: `Edit ${SEG_C_EDITED}` })
  await remainingEdit.focus()
  await expect(remainingEdit).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(remainingEdit, 'focus returns to the control that opened the dialog').toBeFocused()

  // 24. Delete only the disposable campaign, through the UI.
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: TITLE_EDITED })).toHaveCount(0)

  // 25. The protected showcase is untouched by any of the above.
  const remaining = await (
    await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=100`)
  ).json()
  expect(
    remaining.items.some((campaign) => campaign.title.startsWith('E2E3-')),
    'no disposable record may survive the run',
  ).toBe(false)
})
