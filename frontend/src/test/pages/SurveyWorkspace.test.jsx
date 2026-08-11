import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import SurveyWorkspace from '../../pages/SurveyWorkspace'
import {
  CAMPAIGN_LIST,
  FAILED_DATASET,
  HUGGINGFACE_DATASET_SUMMARY,
  PENDING_DATASET,
  RUNNING_DATASET,
  SUCCEEDED_DATASET_SUMMARY,
  SURVEY_CONFIG_DISABLED,
  SURVEY_CONFIG_FAKE,
  SURVEY_CONFIG_HUGGINGFACE,
  datasetList,
} from '../fixtures/survey'

vi.mock('../../lib/api', () => ({
  api: {
    getSurveyConfig: vi.fn(),
    listCampaigns: vi.fn(),
    listSurveyDatasets: vi.fn(),
    importSurveyDataset: vi.fn(),
    analyzeSurveyDataset: vi.fn(),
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

function mockApi({ config = SURVEY_CONFIG_FAKE, datasets = [PENDING_DATASET] } = {}) {
  api.getSurveyConfig.mockResolvedValue(config)
  api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
  api.listSurveyDatasets.mockResolvedValue(datasetList(datasets))
}

/**
 * Submit the import form.
 *
 * `fireEvent.click` on the submit button does not work here: jsdom sets
 * `input.files` when a file is attached but leaves `validity.valid` false on a
 * `required` file input, so its constraint validation blocks the submit event.
 * A real browser marks the input valid once a file is chosen — the Playwright
 * workflow clicks the button for real and proves it.
 */
function submit(dialog) {
  fireEvent.submit(within(dialog).getByRole('button', { name: /Import responses/ }).closest('form'))
}

function renderWorkspace(search = '?campaign=c1') {
  return render(
    <MemoryRouter initialEntries={[`/surveys${search}`]}>
      <Routes>
        <Route path="/surveys" element={<SurveyWorkspace />} />
        <Route path="/surveys/datasets/:datasetId" element={<div>Dataset detail page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('SurveyWorkspace', () => {
  it('states the product contract in its own description', async () => {
    mockApi()
    renderWorkspace()

    expect(await screen.findByRole('heading', { name: 'Survey Intelligence' })).toBeInTheDocument()
    expect(screen.getByText(/without overwriting the model output/i)).toBeInTheDocument()
    expect(screen.getByText(/Import and analysis are separate steps/i)).toBeInTheDocument()
  })

  describe('campaign selection', () => {
    it('lists campaigns and reflects the one in the URL', async () => {
      mockApi()
      renderWorkspace()

      const select = await screen.findByLabelText('Select a campaign')
      expect(select).toHaveValue('c1')
      expect(
        screen.getByRole('option', { name: 'Fictional Safe Routes to School Initiative' }),
      ).toBeInTheDocument()
    })

    it('prompts for a campaign when none is selected, and loads no datasets', async () => {
      mockApi()
      renderWorkspace('')

      expect(await screen.findByText('Select a campaign')).toBeInTheDocument()
      expect(api.listSurveyDatasets).not.toHaveBeenCalled()
    })

    it('fetches the newly selected campaign’s datasets', async () => {
      mockApi()
      renderWorkspace()
      await screen.findByLabelText('Select a campaign')

      fireEvent.change(screen.getByLabelText('Select a campaign'), { target: { value: 'c2' } })

      await waitFor(() => expect(api.listSurveyDatasets).toHaveBeenCalledWith('c2', expect.anything()))
    })
  })

  describe('analyzer configuration', () => {
    it('names the deterministic demo analyzer honestly', async () => {
      mockApi()
      renderWorkspace()

      expect(await screen.findByText('Deterministic demo analyzer')).toBeInTheDocument()
      expect(screen.queryByText(/BERT/i)).not.toBeInTheDocument()
    })

    it('names the local model when one is configured', async () => {
      mockApi({ config: SURVEY_CONFIG_HUGGINGFACE })
      renderWorkspace()

      expect(
        await screen.findByText(/Local model · cardiffnlp\/twitter-roberta-base-sentiment-latest/),
      ).toBeInTheDocument()
    })

    it('explains a disabled analyzer and blocks analysis without hiding the data', async () => {
      mockApi({ config: SURVEY_CONFIG_DISABLED })
      renderWorkspace()

      expect(await screen.findByText('Analyzer not configured')).toBeInTheDocument()
      expect(screen.getByText(/The sentiment analyzer is not configured/)).toBeInTheDocument()
      expect(screen.getByText(/existing results remain fully readable/i)).toBeInTheDocument()

      const analyze = await screen.findByRole('button', { name: /Analyze responses for/ })
      expect(analyze).toBeDisabled()
    })
  })

  describe('dataset list', () => {
    it('shows an empty state with an import action', async () => {
      mockApi({ datasets: [] })
      renderWorkspace()

      expect(await screen.findByText('No survey datasets yet')).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /Import CSV/ }).length).toBeGreaterThan(0)
    })

    it('renders status as text, not colour alone', async () => {
      mockApi({
        datasets: [PENDING_DATASET, RUNNING_DATASET, SUCCEEDED_DATASET_SUMMARY, FAILED_DATASET],
      })
      renderWorkspace()

      expect(await screen.findByText('Pending')).toBeInTheDocument()
      expect(screen.getByText('Analyzing')).toBeInTheDocument()
      expect(screen.getByText('Complete')).toBeInTheDocument()
      expect(screen.getByText('Failed')).toBeInTheDocument()
    })

    it('offers analysis only where the backend would accept it', async () => {
      mockApi({
        datasets: [PENDING_DATASET, RUNNING_DATASET, SUCCEEDED_DATASET_SUMMARY, FAILED_DATASET],
      })
      renderWorkspace()
      await screen.findByText('Pending')

      expect(screen.getByRole('button', { name: /Analyze responses for Spring pulse check/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Retry analysis for Broken dataset/ })).toBeInTheDocument()
      // Running and succeeded offer nothing: a second POST would be a 409.
      expect(screen.queryByRole('button', { name: /for In-flight dataset/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /for Completed pulse check/ })).not.toBeInTheDocument()
      expect(screen.getByText(/A second run is refused while this one is active/)).toBeInTheDocument()
    })

    it('does not label a pending dataset as analyzed by anything', async () => {
      mockApi({ datasets: [PENDING_DATASET] })
      renderWorkspace()

      await screen.findByText('Pending')
      expect(screen.queryByText(/Analyzed by:/)).not.toBeInTheDocument()
      expect(screen.queryByText(/RoBERTa/)).not.toBeInTheDocument()
    })

    it('shows a dataset’s stored provenance, not the current runtime analyzer', async () => {
      // Runtime is the deterministic demo; the dataset was analysed by the
      // real local transformer. The dataset's own record must win.
      mockApi({ config: SURVEY_CONFIG_FAKE, datasets: [HUGGINGFACE_DATASET_SUMMARY] })
      renderWorkspace()

      const card = (await screen.findByText('Local transformer pulse check')).closest('li')
      const provenance = within(card).getByText(/Analyzed by:/).closest('p')
      expect(provenance).toHaveTextContent('Local transformer')
      expect(provenance).toHaveTextContent('RoBERTa · cardiffnlp/twitter-roberta-base-sentiment-latest')
      expect(provenance).not.toHaveTextContent(/Deterministic demo/)
    })

    it('names the deterministic analyzer on a dataset it produced', async () => {
      mockApi({ datasets: [SUCCEEDED_DATASET_SUMMARY] })
      renderWorkspace()

      const card = (await screen.findByText('Completed pulse check')).closest('li')
      expect(within(card).getByText(/Deterministic demo analyzer/)).toBeInTheDocument()
      expect(within(card).getByText(/not a trained model/)).toBeInTheDocument()
    })

    it('shows a safe failure message', async () => {
      mockApi({ datasets: [FAILED_DATASET] })
      renderWorkspace()

      expect(await screen.findByText('The sentiment model could not be loaded.')).toBeInTheDocument()
    })

    it('surfaces a dataset load failure with a retry', async () => {
      api.getSurveyConfig.mockResolvedValue(SURVEY_CONFIG_FAKE)
      api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
      api.listSurveyDatasets.mockRejectedValue(new Error('The CivicPulse API could not be reached.'))
      renderWorkspace()

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The CivicPulse API could not be reached.',
      )
    })
  })

  describe('analysis', () => {
    it('is explicit, and navigates to the result the server returned', async () => {
      mockApi({ datasets: [PENDING_DATASET] })
      api.analyzeSurveyDataset.mockResolvedValue({ id: 'd-pending', status: 'succeeded' })
      renderWorkspace()

      fireEvent.click(await screen.findByRole('button', { name: /Analyze responses for/ }))

      await waitFor(() => expect(api.analyzeSurveyDataset).toHaveBeenCalledWith('d-pending'))
      expect(await screen.findByText('Dataset detail page')).toBeInTheDocument()
    })

    it('never analyses on its own', async () => {
      mockApi({ datasets: [PENDING_DATASET] })
      renderWorkspace()

      await screen.findByText('Pending')
      expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
    })

    it('reports a 409 safely and does not retry by itself', async () => {
      mockApi({ datasets: [PENDING_DATASET] })
      const conflict = new Error('This dataset is currently being analysed.')
      api.analyzeSurveyDataset.mockRejectedValue(conflict)
      renderWorkspace()

      fireEvent.click(await screen.findByRole('button', { name: /Analyze responses for/ }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This dataset is currently being analysed.',
      )
      await waitFor(() => expect(api.analyzeSurveyDataset).toHaveBeenCalledTimes(1))
    })
  })

  describe('import', () => {
    it('opens a labelled dialog stating the constraints', async () => {
      mockApi({ datasets: [] })
      renderWorkspace()

      fireEvent.click((await screen.findAllByRole('button', { name: /Import CSV/ }))[0])

      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByLabelText(/Dataset name/)).toBeInTheDocument()
      expect(within(dialog).getByLabelText(/CSV file/)).toBeInTheDocument()
      expect(within(dialog).getByText(/1 to 200 non-empty responses/)).toBeInTheDocument()
      expect(within(dialog).getByText(/1 MB maximum/)).toBeInTheDocument()
      expect(within(dialog).getByText(/there is no respondent identity of any kind/i)).toBeInTheDocument()
      expect(within(dialog).getByText(/Importing does not start analysis/)).toBeInTheDocument()
    })

    it('rejects a non-CSV file before contacting the API', async () => {
      mockApi({ datasets: [] })
      renderWorkspace()
      fireEvent.click((await screen.findAllByRole('button', { name: /Import CSV/ }))[0])

      const dialog = await screen.findByRole('dialog')
      const file = new File(['nope'], 'notes.txt', { type: 'text/plain' })
      fireEvent.change(within(dialog).getByLabelText(/CSV file/), { target: { files: [file] } })

      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose a .csv file.')
      expect(api.importSurveyDataset).not.toHaveBeenCalled()
    })

    it('submits the file and name to the real endpoint', async () => {
      mockApi({ datasets: [] })
      api.importSurveyDataset.mockResolvedValue({
        dataset: PENDING_DATASET,
        imported_responses: 4,
      })
      renderWorkspace()
      fireEvent.click((await screen.findAllByRole('button', { name: /Import CSV/ }))[0])

      const dialog = await screen.findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Dataset name/), {
        target: { value: 'Spring pulse check' },
      })
      const file = new File(['response\nGreat\n'], 'responses.csv', { type: 'text/csv' })
      fireEvent.change(within(dialog).getByLabelText(/CSV file/), { target: { files: [file] } })
      submit(dialog)

      await waitFor(() =>
        expect(api.importSurveyDataset).toHaveBeenCalledWith('c1', {
          name: 'Spring pulse check',
          file,
        }),
      )
      // Let the post-import refresh settle before the test ends, so the
      // afterEach mock reset cannot land mid-effect.
      expect(await screen.findByText(/Imported 4 responses/)).toBeInTheDocument()
    })

    it('reports a backend validation error without starting analysis', async () => {
      mockApi({ datasets: [] })
      api.importSurveyDataset.mockRejectedValue(
        new Error("Row 3 has a blank 'response' value."),
      )
      renderWorkspace()
      fireEvent.click((await screen.findAllByRole('button', { name: /Import CSV/ }))[0])

      const dialog = await screen.findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Dataset name/), {
        target: { value: 'Bad file' },
      })
      const file = new File(['response\n\n'], 'bad.csv', { type: 'text/csv' })
      fireEvent.change(within(dialog).getByLabelText(/CSV file/), { target: { files: [file] } })
      submit(dialog)

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        "Row 3 has a blank 'response' value.",
      )
      // The name survives so a fixed file can be retried immediately.
      expect(within(dialog).getByLabelText(/Dataset name/)).toHaveValue('Bad file')
      expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
    })

    it('announces the new pending dataset and offers analysis as a separate step', async () => {
      mockApi({ datasets: [] })
      api.importSurveyDataset.mockResolvedValue({
        dataset: PENDING_DATASET,
        imported_responses: 4,
      })
      renderWorkspace()
      fireEvent.click((await screen.findAllByRole('button', { name: /Import CSV/ }))[0])

      const dialog = await screen.findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Dataset name/), {
        target: { value: 'Spring pulse check' },
      })
      const file = new File(['response\nGreat\n'], 'responses.csv', { type: 'text/csv' })
      fireEvent.change(within(dialog).getByLabelText(/CSV file/), { target: { files: [file] } })
      submit(dialog)

      expect(await screen.findByText(/Imported 4 responses/)).toBeInTheDocument()
      expect(screen.getByText(/It is pending — run the analysis when you are ready/)).toBeInTheDocument()
      expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
    })
  })
})
