import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

/**
 * Regression: the import dialog must keep focus in the dataset-name field
 * while a name is typed.
 *
 * The original defect took one character and then moved focus to the header's
 * close button, where the next space bar dismissed the dialog — so a
 * multi-word dataset name was impossible to type. It reproduced only with real
 * per-character keyboard events, which is why nothing here uses `fill()`:
 * `fill()` assigns the value in a single operation and never triggers the
 * re-render that caused it.
 *
 * Runs at both required viewports. No dataset is imported and nothing is
 * analysed, so this spec creates no data and needs no cleanup.
 */

const API_BASE_URL = process.env.PLAYWRIGHT_API_BASE_URL || 'http://localhost:8000'
const NAME = 'QA 30 Response Dataset'
const CSV_PATH = fileURLToPath(
  new URL('./fixtures/synthetic-survey-responses.csv', import.meta.url),
)

/** Any synthetic campaign will do; the dialog needs one to be selectable. */
async function firstCampaignId(request) {
  const response = await request.get(`${API_BASE_URL}/api/v1/campaigns?limit=1`)
  expect(response.ok()).toBeTruthy()
  const body = await response.json()
  expect(body.items.length, 'a synthetic campaign must exist').toBeGreaterThan(0)
  return body.items[0].id
}

for (const viewport of [
  { width: 1440, height: 900, label: 'desktop' },
  { width: 390, height: 844, label: 'mobile' },
]) {
  test(`import dialog keeps focus while typing a name (${viewport.label} ${viewport.width}x${viewport.height})`, async ({
    page,
    request,
  }) => {
    const consoleErrors = []
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    page.on('pageerror', (error) => consoleErrors.push(String(error)))

    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const campaignId = await firstCampaignId(request)

    await page.goto(`/surveys?campaign=${campaignId}`)
    await page.getByRole('heading', { name: 'Survey datasets', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Import CSV' }).first().click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const nameField = dialog.getByLabel(/Dataset name/)
    const closeButton = dialog.getByRole('button', { name: 'Close dialog' })

    // Opens focused on the first real control, not on Close.
    await expect(nameField).toBeFocused()

    // Type one character at a time, checking focus after every one.
    for (const character of NAME) {
      await page.keyboard.press(character === ' ' ? 'Space' : character)
      await expect(nameField, `focus left the field at ${JSON.stringify(character)}`).toBeFocused()
      await expect(closeButton).not.toBeFocused()
    }
    await expect(nameField).toHaveValue(NAME)

    // The dialog is still the one that was opened — it never remounted.
    await expect(dialog).toBeVisible()

    // Backspace and retype.
    for (let index = 0; index < 'Dataset'.length; index += 1) {
      await page.keyboard.press('Backspace')
    }
    await expect(nameField).toHaveValue('QA 30 Response ')
    await nameField.pressSequentially('Fixture', { delay: 5 })
    await expect(nameField).toHaveValue('QA 30 Response Fixture')

    // Select-all and replace, as a paste over a selection would.
    await page.keyboard.press('ControlOrMeta+a')
    await nameField.pressSequentially('Replaced entirely', { delay: 5 })
    await expect(nameField).toHaveValue('Replaced entirely')
    await expect(nameField).toBeFocused()

    // Choosing a file must not disturb the typed name.
    await dialog.getByLabel(/CSV file/).setInputFiles(CSV_PATH)
    await expect(nameField).toHaveValue('Replaced entirely')

    // A validation error must not hand focus to Close either.
    await dialog
      .getByLabel(/CSV file/)
      .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
    await expect(dialog.getByRole('alert')).toContainText('Choose a .csv file.')
    await expect(closeButton).not.toBeFocused()
    await expect(nameField).toHaveValue('Replaced entirely')

    // Still dismissible from the keyboard, and nothing was imported.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(consoleErrors).toEqual([])
  })
}
