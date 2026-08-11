import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import SurveyDatasetDetail from '../../pages/SurveyDatasetDetail'
import {
  CORRECTED_DATASET_DETAIL,
  FAILED_DATASET_DETAIL,
  HUGGINGFACE_DATASET_DETAIL,
  PENDING_DATASET_DETAIL,
  SUCCEEDED_DATASET_DETAIL,
  SURVEY_CONFIG_DISABLED,
  SURVEY_CONFIG_FAKE,
} from '../fixtures/survey'

vi.mock('../../lib/api', () => ({
  api: {
    getSurveyDataset: vi.fn(),
    getSurveyConfig: vi.fn(),
    analyzeSurveyDataset: vi.fn(),
    correctSurveySentiment: vi.fn(),
    clearSurveySentiment: vi.fn(),
    // Added in Phase 4A.1: the page resolves its campaign's protection
    // through `useCampaignProtection`.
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

function mockApi({ dataset = SUCCEEDED_DATASET_DETAIL, config = SURVEY_CONFIG_FAKE } = {}) {
  api.getSurveyDataset.mockResolvedValue(dataset)
  api.getSurveyConfig.mockResolvedValue(config)
  // An ordinary campaign, so the review controls stay available — these tests
  // are about the dataset view, not about protection.
  api.getCampaign.mockResolvedValue({ id: 'c1', title: 'Fictional campaign', protection: 'none' })
}

function renderDetail(datasetId = 'd-done') {
  return render(
    <MemoryRouter initialEntries={[`/surveys/datasets/${datasetId}`]}>
      <Routes>
        <Route path="/surveys/datasets/:datasetId" element={<SurveyDatasetDetail />} />
        <Route path="/surveys" element={<div>Survey workspace</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The section wrapping a heading, so counts can be scoped to one distribution. */
function panel(name) {
  return screen.getByRole('heading', { name }).closest('div')
}

describe('SurveyDatasetDetail', () => {
  describe('loading and failure', () => {
    it('shows a loading state before any data arrives', () => {
      api.getSurveyDataset.mockReturnValue(new Promise(() => {}))
      api.getSurveyConfig.mockReturnValue(new Promise(() => {}))
      renderDetail()

      expect(screen.getByRole('status')).toHaveTextContent('Loading dataset…')
    })

    it('shows a retryable error when the dataset cannot be loaded', async () => {
      api.getSurveyDataset.mockRejectedValue(new Error('Survey dataset not found.'))
      api.getSurveyConfig.mockResolvedValue(SURVEY_CONFIG_FAKE)
      renderDetail('missing')

      expect(await screen.findByRole('alert')).toHaveTextContent('Survey dataset not found.')
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    })
  })

  describe('provenance', () => {
    it('reports the analyzer that produced this result', async () => {
      mockApi()
      renderDetail()

      expect(await screen.findByText('Deterministic demo analyzer')).toBeInTheDocument()
      expect(screen.getByText('v1')).toBeInTheDocument()
      expect(screen.getByText('87.6%')).toBeInTheDocument()
      expect(
        screen.getByText(/The model's own probability, not a measure of correctness/),
      ).toBeInTheDocument()
    })

    it('keeps a local-transformer dataset labelled as such under a fake runtime', async () => {
      mockApi({ dataset: HUGGINGFACE_DATASET_DETAIL, config: SURVEY_CONFIG_FAKE })
      renderDetail('d-hf')

      expect(await screen.findByText('Local transformer')).toBeInTheDocument()
      expect(
        screen.getByText('RoBERTa · cardiffnlp/twitter-roberta-base-sentiment-latest'),
      ).toBeInTheDocument()
      expect(screen.getByText('94.2%')).toBeInTheDocument()
    })

    it('offers no re-analysis on a completed dataset, and says why', async () => {
      mockApi()
      renderDetail()

      await screen.findByRole('heading', { name: 'Sentiment distribution' })
      expect(screen.queryByRole('button', { name: /Analyze responses/ })).not.toBeInTheDocument()
      expect(screen.getByText(/Re-running would replace the labels a reviewer has been correcting/)).toBeInTheDocument()
    })
  })

  describe('pending and failed datasets', () => {
    it('shows imported responses with no sentiment and an explicit analyze action', async () => {
      mockApi({ dataset: PENDING_DATASET_DETAIL })
      renderDetail('d-pending')

      expect(await screen.findByRole('button', { name: /Analyze responses/ })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Imported responses' })).toBeInTheDocument()
      expect(screen.getAllByText('Not analysed').length).toBeGreaterThan(0)
      expect(screen.queryByRole('heading', { name: 'Sentiment distribution' })).not.toBeInTheDocument()
      expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
    })

    it('disables analysis when the analyzer is switched off', async () => {
      mockApi({ dataset: PENDING_DATASET_DETAIL, config: SURVEY_CONFIG_DISABLED })
      renderDetail('d-pending')

      expect(await screen.findByRole('button', { name: /Analyze responses/ })).toBeDisabled()
      expect(screen.getByText(/The analyzer is not configured, so analysis is unavailable/)).toBeInTheDocument()
    })

    it('offers an explicit retry on a failed dataset and shows the safe message', async () => {
      mockApi({ dataset: FAILED_DATASET_DETAIL })
      renderDetail('d-failed')

      expect(await screen.findByRole('button', { name: /Retry analysis/ })).toBeInTheDocument()
      expect(screen.getByText('The sentiment model could not be loaded.')).toBeInTheDocument()
      expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
    })

    it('runs analysis once when asked, and refetches the server result', async () => {
      mockApi({ dataset: PENDING_DATASET_DETAIL })
      api.analyzeSurveyDataset.mockResolvedValue(SUCCEEDED_DATASET_DETAIL)
      renderDetail('d-pending')

      fireEvent.click(await screen.findByRole('button', { name: /Analyze responses/ }))

      await waitFor(() => expect(api.analyzeSurveyDataset).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(api.getSurveyDataset).toHaveBeenCalledTimes(2))
    })

    it('reports an analysis failure without retrying by itself', async () => {
      mockApi({ dataset: PENDING_DATASET_DETAIL })
      api.analyzeSurveyDataset.mockRejectedValue(new Error('This dataset is currently being analysed.'))
      renderDetail('d-pending')

      fireEvent.click(await screen.findByRole('button', { name: /Analyze responses/ }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This dataset is currently being analysed.',
      )
      await waitFor(() => expect(api.analyzeSurveyDataset).toHaveBeenCalledTimes(1))
    })
  })

  describe('distribution', () => {
    it('renders exact counts and percentages from the server', async () => {
      mockApi()
      renderDetail()
      await screen.findByRole('heading', { name: 'Sentiment distribution' })

      const model = panel('Model result')
      const row = (label) => within(model).getByText(label).closest('li')
      expect(row('Positive')).toHaveTextContent('1')
      expect(row('Positive')).toHaveTextContent('25.0%')
      expect(row('Neutral')).toHaveTextContent('2')
      expect(row('Neutral')).toHaveTextContent('50.0%')
      expect(row('Negative')).toHaveTextContent('1')
      expect(row('Negative')).toHaveTextContent('25.0%')
    })

    it('describes the distribution in text for assistive technology', async () => {
      mockApi()
      renderDetail()

      await screen.findByRole('heading', { name: 'Sentiment distribution' })
      expect(
        screen.getByText(
          'Model sentiment across 4 responses: positive 1 (25.0%), neutral 2 (50.0%), negative 1 (25.0%).',
        ),
      ).toBeInTheDocument()
    })

    it('labels every class with text and an icon, not colour alone', async () => {
      mockApi()
      renderDetail()
      await screen.findByRole('heading', { name: 'Sentiment distribution' })

      const model = panel('Model result')
      expect(within(model).getByText('Positive')).toBeInTheDocument()
      expect(within(model).getByText('Neutral')).toBeInTheDocument()
      expect(within(model).getByText('Negative')).toBeInTheDocument()
    })

    it('shows a zero class as 0 and 0.0% rather than hiding it', async () => {
      const zeroNegative = {
        ...SUCCEEDED_DATASET_DETAIL,
        model_distribution: {
          positive: 2,
          neutral: 2,
          negative: 0,
          unlabelled: 0,
          positive_pct: 50,
          neutral_pct: 50,
          negative_pct: 0,
        },
        effective_distribution: {
          positive: 2,
          neutral: 2,
          negative: 0,
          unlabelled: 0,
          positive_pct: 50,
          neutral_pct: 50,
          negative_pct: 0,
        },
      }
      mockApi({ dataset: zeroNegative })
      renderDetail()
      await screen.findByRole('heading', { name: 'Sentiment distribution' })

      const model = panel('Model result')
      const negativeRow = within(model).getByText('Negative').closest('li')
      expect(negativeRow).toHaveTextContent('0')
      expect(negativeRow).toHaveTextContent('0.0%')
    })
  })

  describe('model versus effective', () => {
    it('says the two agree when nothing has been corrected', async () => {
      mockApi()
      renderDetail()

      expect(await screen.findByText(/No corrections yet,/)).toBeInTheDocument()
      expect(screen.getByText(/the effective result equals the model result/)).toBeInTheDocument()
      expect(screen.getByText(/0 human-reviewed/)).toBeInTheDocument()
    })

    it('explains why the two differ once a correction exists', async () => {
      mockApi({ dataset: CORRECTED_DATASET_DETAIL })
      renderDetail()

      expect(
        await screen.findByText(/The two distributions differ because 1 response has been corrected/),
      ).toBeInTheDocument()
      expect(
        screen.getByText(/The model’s own labels are unchanged and still stored/),
      ).toBeInTheDocument()
      // Never implies the correction feeds back into the model.
      expect(screen.getByText(/does not train or alter the model/)).toBeInTheDocument()
    })

    it('keeps the model distribution unchanged while the effective one moves', async () => {
      mockApi({ dataset: CORRECTED_DATASET_DETAIL })
      renderDetail()

      await screen.findByRole('heading', { name: 'Sentiment distribution' })
      const model = panel('Model result')
      const effective = panel('Effective result')

      expect(within(model).getByText('Neutral').closest('li')).toHaveTextContent('2')
      expect(within(effective).getByText('Neutral').closest('li')).toHaveTextContent('1')
      expect(within(effective).getByText('Negative').closest('li')).toHaveTextContent('2')
    })
  })

  describe('response review', () => {
    it('shows text, segment, model label, confidence, and effective result', async () => {
      mockApi()
      renderDetail()

      const card = (await screen.findByText('The crossings feel safer for my kids.')).closest('li')
      expect(within(card).getByText('Row 1')).toBeInTheDocument()
      expect(within(card).getByText(/Parents/)).toBeInTheDocument()
      expect(within(card).getByText('Model sentiment')).toBeInTheDocument()
      expect(within(card).getByText('94.1% confidence')).toBeInTheDocument()
      expect(within(card).getByText('Effective result')).toBeInTheDocument()
    })

    it('states that the filter uses effective sentiment', async () => {
      mockApi()
      renderDetail()

      expect(await screen.findByText(/Filter by effective sentiment:/)).toBeInTheDocument()
      expect(
        screen.getByText(/a human correction wins over the model’s label, matching how the API filters/),
      ).toBeInTheDocument()
    })

    it('filters the visible responses without hiding the total', async () => {
      mockApi()
      renderDetail()
      await screen.findByText('The crossings feel safer for my kids.')

      fireEvent.click(screen.getByRole('button', { name: 'Negative (1)' }))

      expect(screen.getByText('The detours have been a nightmare.')).toBeInTheDocument()
      expect(screen.queryByText('The crossings feel safer for my kids.')).not.toBeInTheDocument()
      expect(screen.getByText(/4 total/)).toBeInTheDocument()
    })

    it('explains an empty filter result without implying data loss', async () => {
      const zero = { positive: 1, neutral: 2, negative: 0, unlabelled: 0,
        positive_pct: 33.3, neutral_pct: 66.7, negative_pct: 0 }
      const noNegative = {
        ...SUCCEEDED_DATASET_DETAIL,
        model_distribution: zero,
        effective_distribution: zero,
        total_responses: 3,
        responses: SUCCEEDED_DATASET_DETAIL.responses.filter(
          (entry) => entry.effective_sentiment !== 'negative',
        ),
      }
      mockApi({ dataset: noNegative })
      renderDetail()
      await screen.findByText('The crossings feel safer for my kids.')

      fireEvent.click(screen.getByRole('button', { name: 'Negative (0)' }))

      expect(screen.getByText('No responses match this filter')).toBeInTheDocument()
      expect(screen.getByText(/Every response is still stored and counted/)).toBeInTheDocument()
    })
  })

  describe('corrections', () => {
    it('sends the correction and refetches rather than guessing the outcome', async () => {
      mockApi()
      api.correctSurveySentiment.mockResolvedValue({})
      renderDetail()
      const card = (await screen.findByText('The meeting is scheduled for Tuesday.')).closest('li')

      fireEvent.click(within(card).getByRole('button', { name: 'Mark row 2 as Negative' }))

      await waitFor(() =>
        expect(api.correctSurveySentiment).toHaveBeenCalledWith('d-done', 'r2', 'negative'),
      )
      await waitFor(() => expect(api.getSurveyDataset).toHaveBeenCalledTimes(2))
    })

    it('keeps the model label and confidence visible after a correction', async () => {
      mockApi({ dataset: CORRECTED_DATASET_DETAIL })
      renderDetail()
      const card = (await screen.findByText('The meeting is scheduled for Tuesday.')).closest('li')

      expect(within(card).getByText('Model sentiment')).toBeInTheDocument()
      // Scoped to the labelled slot: "Neutral" is also a correction button.
      expect(within(card).getByText('Model sentiment').parentElement).toHaveTextContent('Neutral')
      expect(within(card).getByText('88.0% confidence')).toBeInTheDocument()
      expect(within(card).getByText('Human-reviewed')).toBeInTheDocument()
      expect(
        within(card).getByText(/Original model result preserved/),
      ).toBeInTheDocument()
    })

    it('marks the active correction so repeating it is visibly a no-op', async () => {
      mockApi({ dataset: CORRECTED_DATASET_DETAIL })
      renderDetail()
      const card = (await screen.findByText('The meeting is scheduled for Tuesday.')).closest('li')

      expect(within(card).getByRole('button', { name: 'Mark row 2 as Negative' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      expect(within(card).getByRole('button', { name: 'Mark row 2 as Positive' })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    })

    it('offers a clear action only where a correction exists', async () => {
      mockApi({ dataset: CORRECTED_DATASET_DETAIL })
      renderDetail()
      await screen.findByText('The meeting is scheduled for Tuesday.')

      expect(screen.getByRole('button', { name: 'Clear the correction on row 2' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Clear the correction on row 1' }),
      ).not.toBeInTheDocument()
    })

    it('clears a correction through the real endpoint', async () => {
      mockApi({ dataset: CORRECTED_DATASET_DETAIL })
      api.clearSurveySentiment.mockResolvedValue({})
      renderDetail()
      await screen.findByText('The meeting is scheduled for Tuesday.')

      fireEvent.click(screen.getByRole('button', { name: 'Clear the correction on row 2' }))

      await waitFor(() => expect(api.clearSurveySentiment).toHaveBeenCalledWith('d-done', 'r2'))
      await waitFor(() => expect(api.getSurveyDataset).toHaveBeenCalledTimes(2))
    })

    it('prevents a duplicate submission while one is in flight', async () => {
      mockApi()
      let resolve
      api.correctSurveySentiment.mockReturnValue(new Promise((r) => { resolve = r }))
      renderDetail()
      const card = (await screen.findByText('The meeting is scheduled for Tuesday.')).closest('li')

      const button = within(card).getByRole('button', { name: 'Mark row 2 as Negative' })
      fireEvent.click(button)

      await waitFor(() => expect(button).toBeDisabled())
      // Other rows are disabled too, so a second row cannot race the first.
      const other = (screen.getByText('The crossings feel safer for my kids.')).closest('li')
      expect(within(other).getByRole('button', { name: 'Mark row 1 as Negative' })).toBeDisabled()

      resolve({})
      await waitFor(() => expect(api.correctSurveySentiment).toHaveBeenCalledTimes(1))
      // Let the refetch that follows the save settle, so the afterEach mock
      // reset cannot land while the effect is still in flight.
      await waitFor(() => expect(api.getSurveyDataset).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(button).toBeEnabled())
    })

    it('reports a failed correction safely', async () => {
      mockApi()
      api.correctSurveySentiment.mockRejectedValue(
        new Error('This response has not been analysed yet.'),
      )
      renderDetail()
      const card = (await screen.findByText('The meeting is scheduled for Tuesday.')).closest('li')

      fireEvent.click(within(card).getByRole('button', { name: 'Mark row 2 as Negative' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This response has not been analysed yet.',
      )
    })
  })
})
