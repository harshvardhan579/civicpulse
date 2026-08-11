import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import SurveyDatasetDetail from '../../pages/SurveyDatasetDetail'
import {
  PENDING_DATASET_DETAIL,
  SUCCEEDED_DATASET_DETAIL,
  SURVEY_CONFIG_FAKE,
} from '../fixtures/survey'

vi.mock('../../lib/api', () => ({
  api: {
    getSurveyDataset: vi.fn(),
    getSurveyConfig: vi.fn(),
    analyzeSurveyDataset: vi.fn(),
    correctSurveySentiment: vi.fn(),
    clearSurveySentiment: vi.fn(),
    deleteSurveyDataset: vi.fn(),
    // Added in Phase 4A.1: the page resolves its campaign's protection
    // through `useCampaignProtection`, so this call now exists on every
    // render of the dataset detail page.
    getCampaign: vi.fn(),
  },
}))

afterEach(async () => {
  // Flush in-flight effects before clearing mock implementations. A reset that
  // lands mid-request makes the next call return `undefined`, which surfaces
  // inside `useApiResource` as "Cannot read properties of undefined (reading
  // 'then')". It is timing-dependent, so it passed locally for weeks and only
  // failed on a CI runner.
  await act(async () => {})
  vi.resetAllMocks()
})

function mockApi({ dataset = SUCCEEDED_DATASET_DETAIL, protection = 'none' } = {}) {
  api.getSurveyDataset.mockResolvedValue(dataset)
  api.getSurveyConfig.mockResolvedValue(SURVEY_CONFIG_FAKE)
  // An ordinary campaign by default, so deletion stays available — these
  // tests are about the deletion workflow, not about protection.
  api.getCampaign.mockResolvedValue({ id: 'c1', title: 'Fictional campaign', protection })
}

function renderDetail(datasetId = 'd-done') {
  return render(
    <MemoryRouter initialEntries={[`/surveys/datasets/${datasetId}`]}>
      <Routes>
        <Route path="/surveys/datasets/:datasetId" element={<SurveyDatasetDetail />} />
        <Route path="/surveys" element={<div>Survey Intelligence workspace</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The page button, not the one inside the dialog. */
async function openConfirmation() {
  fireEvent.click(await screen.findByRole('button', { name: 'Delete dataset' }))
  return screen.getByRole('dialog')
}

describe('Survey dataset deletion', () => {
  describe('discoverability', () => {
    it('offers Delete dataset on a completed dataset', async () => {
      mockApi()
      renderDetail()

      expect(await screen.findByRole('button', { name: 'Delete dataset' })).toBeInTheDocument()
    })

    it('offers it on a pending dataset too', async () => {
      mockApi({ dataset: PENDING_DATASET_DETAIL })
      renderDetail('d-pending')

      expect(await screen.findByRole('button', { name: 'Delete dataset' })).toBeInTheDocument()
    })

    it('does not say "survey" — the product stores imported response datasets', async () => {
      mockApi()
      renderDetail()

      await screen.findByRole('button', { name: 'Delete dataset' })
      expect(screen.queryByRole('button', { name: /Delete survey/i })).not.toBeInTheDocument()
    })
  })

  describe('confirmation', () => {
    it('opens a dialog naming the exact dataset', async () => {
      mockApi()
      renderDetail()

      const dialog = await openConfirmation()
      expect(
        within(dialog).getByRole('heading', { name: 'Delete “Completed pulse check”?' }),
      ).toBeInTheDocument()
      expect(
        within(dialog).getByText(
          'This permanently removes the imported responses, analysis results, and human corrections.',
        ),
      ).toBeInTheDocument()
      expect(within(dialog).getByText('This action cannot be undone.')).toBeInTheDocument()
    })

    it('deletes nothing merely by opening', async () => {
      mockApi()
      renderDetail()

      await openConfirmation()
      expect(api.deleteSurveyDataset).not.toHaveBeenCalled()
    })

    it('closes on Cancel without a request', async () => {
      mockApi()
      renderDetail()
      const dialog = await openConfirmation()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(api.deleteSurveyDataset).not.toHaveBeenCalled()
    })

    it('closes on Escape without a request', async () => {
      mockApi()
      renderDetail()
      await openConfirmation()

      fireEvent.keyDown(document, { key: 'Escape' })

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(api.deleteSurveyDataset).not.toHaveBeenCalled()
    })
  })

  describe('accessibility', () => {
    it('puts initial focus on the safe action, not on Delete', async () => {
      mockApi()
      renderDetail()
      const dialog = await openConfirmation()

      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(document.activeElement).not.toBe(
        within(dialog).getByRole('button', { name: 'Delete dataset' }),
      )
    })

    it('keeps the close button reachable without letting it take focus', async () => {
      mockApi()
      renderDetail()
      const dialog = await openConfirmation()

      const close = within(dialog).getByRole('button', { name: 'Close dialog' })
      expect(close).toBeInTheDocument()
      expect(document.activeElement).not.toBe(close)
    })

    it('does not let the close button steal focus across a re-render', async () => {
      // The Phase 3C regression, guarded here too: ConfirmDialog owns state
      // and re-renders while open, and every caller passes an inline arrow for
      // onCancel.
      mockApi()
      renderDetail()
      const dialog = await openConfirmation()
      const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
      const close = within(dialog).getByRole('button', { name: 'Close dialog' })

      api.deleteSurveyDataset.mockRejectedValue(new Error('nope'))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete dataset' }))
      await screen.findByRole('alert')

      expect(document.activeElement).not.toBe(close)
      expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' })).toBe(cancel)
    })
  })

  describe('confirmed deletion', () => {
    it('sends exactly one DELETE for this dataset', async () => {
      mockApi()
      api.deleteSurveyDataset.mockResolvedValue(null)
      renderDetail()
      const dialog = await openConfirmation()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete dataset' }))

      await waitFor(() => expect(api.deleteSurveyDataset).toHaveBeenCalledWith('d-done'))
      expect(api.deleteSurveyDataset).toHaveBeenCalledTimes(1)
    })

    it('navigates to the campaign-scoped workspace', async () => {
      mockApi()
      api.deleteSurveyDataset.mockResolvedValue(null)
      renderDetail()
      const dialog = await openConfirmation()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete dataset' }))

      expect(await screen.findByText('Survey Intelligence workspace')).toBeInTheDocument()
    })

    it('leaves no stale dataset view behind', async () => {
      mockApi()
      api.deleteSurveyDataset.mockResolvedValue(null)
      renderDetail()
      const dialog = await openConfirmation()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete dataset' }))

      await screen.findByText('Survey Intelligence workspace')
      expect(screen.queryByText('Completed pulse check')).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Sentiment distribution' })).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('refuses a second submission while one is in flight', async () => {
      mockApi()
      let resolve
      api.deleteSurveyDataset.mockReturnValue(new Promise((r) => { resolve = r }))
      renderDetail()
      const dialog = await openConfirmation()
      const confirm = within(dialog).getByRole('button', { name: 'Delete dataset' })

      fireEvent.click(confirm)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled())
      // Rapid double-click: the second and third presses must do nothing.
      fireEvent.click(screen.getByRole('button', { name: 'Deleting…' }))
      fireEvent.click(screen.getByRole('button', { name: 'Deleting…' }))

      expect(api.deleteSurveyDataset).toHaveBeenCalledTimes(1)
      resolve(null)
      await screen.findByText('Survey Intelligence workspace')
    })
  })

  describe('failure', () => {
    it('stays on the dataset page and shows a safe error', async () => {
      mockApi()
      api.deleteSurveyDataset.mockRejectedValue(
        new Error('This dataset is being analysed and cannot be deleted until that finishes.'),
      )
      renderDetail()
      const dialog = await openConfirmation()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete dataset' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This dataset is being analysed and cannot be deleted until that finishes.',
      )
      // No false success: still on the detail page, dialog still open.
      expect(screen.queryByText('Survey Intelligence workspace')).not.toBeInTheDocument()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Sentiment distribution' })).toBeInTheDocument()
    })

    it('allows a retry after a failure', async () => {
      mockApi()
      api.deleteSurveyDataset.mockRejectedValueOnce(new Error('Temporary failure.'))
      renderDetail()
      const dialog = await openConfirmation()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete dataset' }))
      await screen.findByRole('alert')

      api.deleteSurveyDataset.mockResolvedValue(null)
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete dataset' }))

      expect(await screen.findByText('Survey Intelligence workspace')).toBeInTheDocument()
      expect(api.deleteSurveyDataset).toHaveBeenCalledTimes(2)
    })
  })
})
