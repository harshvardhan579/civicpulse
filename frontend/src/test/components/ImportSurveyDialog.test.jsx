import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ImportSurveyDialog from '../../components/ImportSurveyDialog'
import { api } from '../../lib/api'
import { CAMPAIGN_LIST, PENDING_DATASET, SURVEY_CONFIG_FAKE } from '../fixtures/survey'

vi.mock('../../lib/api', () => ({ api: { importSurveyDataset: vi.fn() } }))

afterEach(async () => {
  // Flush in-flight effects before clearing mock implementations. A reset that
  // lands mid-request makes the next call return `undefined`, which surfaces
  // inside `useApiResource` as "Cannot read properties of undefined (reading
  // 'then')". It is timing-dependent, so it passed locally for weeks and only
  // failed on a CI runner.
  await act(async () => {})
  vi.resetAllMocks()
})

const CAMPAIGN = CAMPAIGN_LIST.items[0]
const NAME = 'QA 30 Response Dataset'

/**
 * Render the dialog the way the workspace does — with a **fresh arrow function
 * for `onClose` on every render**.
 *
 * That detail is the whole point. The focus bug only appeared because every
 * caller passes an inline arrow, giving `onClose` a new identity per render;
 * a test that passed one stable `vi.fn()` would not reproduce it.
 */
function renderDialog({ onClose = vi.fn(), onImported = vi.fn() } = {}) {
  function Harness() {
    const [, force] = React.useState(0)
    return (
      <>
        <button type="button" onClick={() => force((n) => n + 1)}>
          Outside trigger
        </button>
        <ImportSurveyDialog
          open
          onClose={() => onClose()}
          campaign={CAMPAIGN}
          config={SURVEY_CONFIG_FAKE}
          onImported={(result) => onImported(result)}
        />
      </>
    )
  }
  return render(<Harness />)
}

/** Type one character at a time, as a keyboard produces them. */
function typeCharacters(input, text) {
  for (const character of text) {
    fireEvent.keyDown(input, { key: character })
    fireEvent.change(input, { target: { value: input.value + character } })
    fireEvent.keyUp(input, { key: character })
  }
}

const csvFile = () =>
  new File(['response\nThe crossings feel safer.\n'], 'valid-30-mixed.csv', {
    type: 'text/csv',
  })

describe('ImportSurveyDialog focus behaviour', () => {
  it('opens with focus in the dataset name field, not on the close button', () => {
    renderDialog()

    const input = screen.getByLabelText(/Dataset name/)
    expect(document.activeElement).toBe(input)
    expect(document.activeElement).not.toBe(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }),
    )
  })

  it('accepts a full multi-character name typed one character at a time', () => {
    renderDialog()
    const input = screen.getByLabelText(/Dataset name/)
    input.focus()

    const activeAfterEach = []
    for (const character of NAME) {
      fireEvent.keyDown(input, { key: character })
      fireEvent.change(input, { target: { value: input.value + character } })
      fireEvent.keyUp(input, { key: character })
      activeAfterEach.push(document.activeElement)
    }

    expect(input).toHaveValue(NAME)
    // Focus never left the field, and the field was never remounted.
    expect(activeAfterEach.every((element) => element === input)).toBe(true)
    expect(screen.getByLabelText(/Dataset name/)).toBe(input)
  })

  it('never hands focus to the close button while typing', () => {
    renderDialog()
    const input = screen.getByLabelText(/Dataset name/)
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' })
    input.focus()

    for (const character of NAME) {
      fireEvent.change(input, { target: { value: input.value + character } })
      expect(document.activeElement, `focus left the field at ${JSON.stringify(character)}`).not.toBe(close)
    }
  })

  it('keeps the typed name when a CSV is selected', () => {
    renderDialog()
    const input = screen.getByLabelText(/Dataset name/)
    input.focus()
    typeCharacters(input, NAME)

    const file = csvFile()
    fireEvent.change(screen.getByLabelText(/CSV file/), { target: { files: [file] } })

    expect(screen.getByLabelText(/Dataset name/)).toHaveValue(NAME)
    expect(screen.getByText(/Selected: valid-30-mixed\.csv/)).toBeInTheDocument()
  })

  it('supports backspace and replacement', () => {
    renderDialog()
    const input = screen.getByLabelText(/Dataset name/)
    input.focus()
    typeCharacters(input, NAME)

    // Backspace the trailing word one character at a time.
    for (let index = 0; index < 'Dataset'.length; index += 1) {
      fireEvent.keyDown(input, { key: 'Backspace' })
      fireEvent.change(input, { target: { value: input.value.slice(0, -1) } })
    }
    expect(input).toHaveValue('QA 30 Response ')

    typeCharacters(input, 'Fixture')
    expect(input).toHaveValue('QA 30 Response Fixture')
    expect(document.activeElement).toBe(input)

    // Select-all replacement, as a paste over a selection would produce.
    fireEvent.change(input, { target: { value: 'Replaced entirely' } })
    expect(input).toHaveValue('Replaced entirely')
  })

  it('keeps focus in the field when a validation error appears', () => {
    renderDialog()
    const input = screen.getByLabelText(/Dataset name/)
    input.focus()
    typeCharacters(input, NAME)

    // Rejected client-side: wrong file type.
    fireEvent.change(screen.getByLabelText(/CSV file/), {
      target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] },
    })

    expect(screen.getByRole('alert')).toHaveTextContent('Choose a .csv file.')
    expect(screen.getByLabelText(/Dataset name/)).toHaveValue(NAME)
    expect(document.activeElement).not.toBe(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }),
    )
  })

  it('survives an unrelated parent re-render without losing the typed name', () => {
    renderDialog()
    const input = screen.getByLabelText(/Dataset name/)
    input.focus()
    typeCharacters(input, NAME)

    fireEvent.click(screen.getByRole('button', { name: 'Outside trigger' }))

    expect(screen.getByLabelText(/Dataset name/)).toHaveValue(NAME)
    expect(screen.getByLabelText(/Dataset name/)).toBe(input)
  })

  it('can still be closed from the keyboard', () => {
    const onClose = vi.fn()
    renderDialog({ onClose })
    const input = screen.getByLabelText(/Dataset name/)
    input.focus()
    typeCharacters(input, NAME)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps the close button reachable and operable', () => {
    const onClose = vi.fn()
    renderDialog({ onClose })
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' })

    // Reachable: it is a real button with an accessible name, not tabIndex -1.
    expect(close).not.toHaveAttribute('tabindex', '-1')
    close.focus()
    expect(document.activeElement).toBe(close)

    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('submits the typed name, character-by-character, to the API', async () => {
    const onImported = vi.fn()
    api.importSurveyDataset.mockResolvedValue({
      dataset: PENDING_DATASET,
      imported_responses: 30,
    })
    renderDialog({ onImported })

    const input = screen.getByLabelText(/Dataset name/)
    input.focus()
    typeCharacters(input, NAME)
    const file = csvFile()
    fireEvent.change(screen.getByLabelText(/CSV file/), { target: { files: [file] } })

    // jsdom leaves a required file input's validity false even with a file
    // attached, so it blocks a click-driven submit. The real click path is
    // covered by the Playwright workflow.
    fireEvent.submit(screen.getByRole('button', { name: /Import responses/ }).closest('form'))

    await waitFor(() =>
      expect(api.importSurveyDataset).toHaveBeenCalledWith(CAMPAIGN.id, { name: NAME, file }),
    )
    await waitFor(() => expect(onImported).toHaveBeenCalled())
  })
})
