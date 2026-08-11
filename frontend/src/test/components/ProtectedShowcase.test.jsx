import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ReadOnlyNotice from '../../components/ReadOnlyNotice'
import SegmentCard from '../../components/SegmentCard'
import SurveyDatasetCard from '../../components/SurveyDatasetCard'
import SurveyResponseCard from '../../components/SurveyResponseCard'
import { api } from '../../lib/api'
import SurveyDatasetDetail from '../../pages/SurveyDatasetDetail'
import SurveyWorkspace from '../../pages/SurveyWorkspace'
import {
  CAMPAIGN_LIST,
  PENDING_DATASET,
  RESPONSES,
  SUCCEEDED_DATASET_DETAIL,
  SURVEY_CONFIG_FAKE,
  datasetList,
} from '../fixtures/survey'

vi.mock('../../lib/api', () => ({
  api: {
    getSurveyConfig: vi.fn(),
    listCampaigns: vi.fn(),
    listSurveyDatasets: vi.fn(),
    importSurveyDataset: vi.fn(),
    analyzeSurveyDataset: vi.fn(),
    getSurveyDataset: vi.fn(),
    getCampaign: vi.fn(),
    correctSurveySentiment: vi.fn(),
    clearSurveySentiment: vi.fn(),
    deleteSurveyDataset: vi.fn(),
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

const SHOWCASE_CAMPAIGN = { ...CAMPAIGN_LIST.items[0], protection: 'showcase' }
const VISITOR_CAMPAIGN = { ...CAMPAIGN_LIST.items[0], protection: 'visitor' }

describe('ReadOnlyNotice', () => {
  it('explains itself as visible text, not a hover-only tooltip', () => {
    render(<ReadOnlyNotice action="Importing" />)

    const note = screen.getByRole('note')
    expect(note).toHaveTextContent('Importing is unavailable.')
    expect(note).toHaveTextContent('showcase campaign')
    expect(note).toHaveTextContent('Create your own campaign')
    // A `title` attribute is unreachable on a touch device.
    expect(note).not.toHaveAttribute('title')
  })
})

describe('SegmentCard', () => {
  const segment = {
    id: 's1',
    name: 'Synthetic riders',
    perspective: 'Synthetic perspective.',
    priorities: [],
    concerns: [],
    information_needs: [],
  }

  it('offers edit and remove on an ordinary campaign', () => {
    render(<SegmentCard segment={segment} onEdit={vi.fn()} onDelete={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Edit Synthetic riders' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Synthetic riders' })).toBeInTheDocument()
  })

  it('omits both on a protected campaign, keeping the content readable', () => {
    render(<SegmentCard segment={segment} onEdit={vi.fn()} onDelete={vi.fn()} readOnly />)

    expect(screen.queryByRole('button', { name: /Edit /})).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove /})).not.toBeInTheDocument()
    expect(screen.getByText('Synthetic riders')).toBeInTheDocument()
    expect(screen.getByText('Synthetic perspective.')).toBeInTheDocument()
  })
})

describe('SurveyDatasetCard', () => {
  it('offers analysis on a pending visitor dataset', () => {
    render(
      <MemoryRouter>
        <ul>
          <SurveyDatasetCard dataset={PENDING_DATASET} onAnalyze={vi.fn()} canAnalyze />
        </ul>
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: /Analyze responses for/ })).toBeInTheDocument()
  })

  it('offers none on a protected dataset, but still links to the results', () => {
    render(
      <MemoryRouter>
        <ul>
          <SurveyDatasetCard dataset={PENDING_DATASET} onAnalyze={vi.fn()} canAnalyze readOnly />
        </ul>
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: /Analyze responses/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /View dataset/ })).toBeInTheDocument()
  })
})

describe('SurveyResponseCard', () => {
  it('offers correction controls on a visitor dataset', () => {
    render(
      <ul>
        <SurveyResponseCard response={RESPONSES[0]} onCorrect={vi.fn()} onClear={vi.fn()} />
      </ul>,
    )
    expect(screen.getByRole('group', { name: 'Correct to:' })).toBeInTheDocument()
  })

  it('omits them when read-only, while keeping every result visible', () => {
    render(
      <ul>
        <SurveyResponseCard response={RESPONSES[0]} onCorrect={vi.fn()} onClear={vi.fn()} readOnly />
      </ul>,
    )
    expect(screen.queryByRole('group', { name: 'Correct to:' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Mark row/ })).not.toBeInTheDocument()
    // The analysis itself is the point of the showcase.
    expect(screen.getByText('Model sentiment')).toBeInTheDocument()
    expect(screen.getByText('Effective result')).toBeInTheDocument()
    expect(screen.getByText('94.1% confidence')).toBeInTheDocument()
  })
})

describe('SurveyWorkspace under protection', () => {
  function mockWorkspace(campaign) {
    api.getSurveyConfig.mockResolvedValue(SURVEY_CONFIG_FAKE)
    api.listCampaigns.mockResolvedValue({ ...CAMPAIGN_LIST, items: [campaign] })
    api.listSurveyDatasets.mockResolvedValue(datasetList([PENDING_DATASET]))
  }

  function renderWorkspace() {
    return render(
      <MemoryRouter initialEntries={['/surveys?campaign=c1']}>
        <Routes>
          <Route path="/surveys" element={<SurveyWorkspace />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('offers import on a visitor campaign', async () => {
    mockWorkspace(VISITOR_CAMPAIGN)
    renderWorkspace()

    expect(await screen.findByRole('button', { name: 'Import CSV' })).toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('replaces it with an explanation on the showcase', async () => {
    mockWorkspace(SHOWCASE_CAMPAIGN)
    renderWorkspace()

    expect(await screen.findByRole('note')).toHaveTextContent('Importing is unavailable.')
    expect(screen.queryByRole('button', { name: 'Import CSV' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Analyze responses/ })).not.toBeInTheDocument()
  })

  it('sends no mutation merely by rendering', async () => {
    mockWorkspace(SHOWCASE_CAMPAIGN)
    renderWorkspace()

    await screen.findByRole('note')
    expect(api.importSurveyDataset).not.toHaveBeenCalled()
    expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
  })
})

describe('SurveyDatasetDetail under protection', () => {
  function mockDetail(campaign) {
    api.getSurveyDataset.mockResolvedValue(SUCCEEDED_DATASET_DETAIL)
    api.getSurveyConfig.mockResolvedValue(SURVEY_CONFIG_FAKE)
    api.getCampaign.mockResolvedValue(campaign)
  }

  function renderDetail() {
    return render(
      <MemoryRouter initialEntries={['/surveys/datasets/d-done']}>
        <Routes>
          <Route path="/surveys/datasets/:datasetId" element={<SurveyDatasetDetail />} />
          <Route path="/surveys" element={<div>workspace</div>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('offers deletion and corrections on a visitor dataset', async () => {
    mockDetail(VISITOR_CAMPAIGN)
    renderDetail()

    expect(await screen.findByRole('button', { name: 'Delete dataset' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Mark row/ }).length).toBeGreaterThan(0)
  })

  it('offers neither on a showcase dataset, and says why', async () => {
    mockDetail(SHOWCASE_CAMPAIGN)
    renderDetail()

    await waitFor(() =>
      expect(screen.getByRole('note')).toHaveTextContent('Editing this dataset is unavailable.'),
    )
    expect(screen.queryByRole('button', { name: 'Delete dataset' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Mark row/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Clear the correction/ })).not.toBeInTheDocument()
  })

  it('keeps the analytics fully readable', async () => {
    mockDetail(SHOWCASE_CAMPAIGN)
    renderDetail()

    await screen.findByRole('heading', { name: 'Sentiment distribution' })
    const model = screen.getByRole('heading', { name: 'Model result' }).closest('div')
    expect(within(model).getByText('Positive')).toBeInTheDocument()
    // Filtering is a read, so it stays.
    expect(screen.getByRole('button', { name: 'All', exact: true })).toBeInTheDocument()
  })

  it('sends no mutation merely by rendering', async () => {
    mockDetail(SHOWCASE_CAMPAIGN)
    renderDetail()

    await waitFor(() => expect(screen.getByRole('note')).toBeInTheDocument())
    expect(api.deleteSurveyDataset).not.toHaveBeenCalled()
    expect(api.correctSurveySentiment).not.toHaveBeenCalled()
    expect(api.clearSurveySentiment).not.toHaveBeenCalled()
    expect(api.analyzeSurveyDataset).not.toHaveBeenCalled()
  })

  it('does not disable a visitor dataset when the campaign lookup fails', async () => {
    // Fails open on purpose: the backend refuses anything it must, and
    // disabling the interface on a slow or failed request would be worse.
    api.getSurveyDataset.mockResolvedValue(SUCCEEDED_DATASET_DETAIL)
    api.getSurveyConfig.mockResolvedValue(SURVEY_CONFIG_FAKE)
    api.getCampaign.mockRejectedValue(new Error('unreachable'))
    renderDetail()

    expect(await screen.findByRole('button', { name: 'Delete dataset' })).toBeInTheDocument()
  })
})
