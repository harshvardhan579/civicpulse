import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import CampaignDetail from '../../pages/CampaignDetail'

vi.mock('../../lib/api', () => ({
  api: {
    getCampaign: vi.fn(),
    createSegment: vi.fn(),
    updateSegment: vi.fn(),
    deleteSegment: vi.fn(),
    deleteCampaign: vi.fn(),
  },
}))

const CAMPAIGN = {
  id: 'c1',
  title: 'Fictional Safe Routes to School Initiative',
  issue_area: 'Public infrastructure',
  jurisdiction: 'Cedar Hollow',
  status: 'ready',
  is_synthetic: true,
  segment_count: 1,
  objective: 'Reduce pedestrian risk on the highest-incident routes this cycle.',
  background: 'Synthetic background text describing the fictional scenario in full detail.',
  proposed_action: 'Propose a phased crosswalk and signal-timing upgrade this cycle.',
  key_facts: [],
  guardrails: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  segments: [
    {
      id: 's1',
      campaign_id: 'c1',
      name: 'Daily Transit Riders',
      perspective: 'Synthetic perspective: relies on transit daily.',
      priorities: [],
      concerns: [],
      information_needs: [],
      is_synthetic: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
}

afterEach(() => {
  vi.resetAllMocks()
})

function renderDetail() {
  return render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns" element={<div>Campaigns list page</div>} />
        <Route path="/campaigns/:campaignId" element={<CampaignDetail />} />
        <Route path="/campaigns/:campaignId/edit" element={<div>Edit page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('CampaignDetail', () => {
  it('renders the campaign brief and its audience segments', async () => {
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    renderDetail()

    expect(await screen.findByRole('heading', { name: CAMPAIGN.title })).toBeInTheDocument()
    expect(screen.getByText('Daily Transit Riders')).toBeInTheDocument()
    expect(screen.getByText('Ready')).toBeInTheDocument()
  })

  it('shows a not-found error state for a missing campaign', async () => {
    api.getCampaign.mockRejectedValue(new Error('Campaign not found.'))
    renderDetail()
    expect(await screen.findByRole('alert')).toHaveTextContent('Campaign not found.')
  })

  it('adds a new segment through the dialog and refreshes the list', async () => {
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    api.createSegment.mockResolvedValue({ id: 's2' })
    renderDetail()

    await screen.findByRole('heading', { name: CAMPAIGN.title })
    fireEvent.click(screen.getByRole('button', { name: 'Add segment' }))

    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Weekend Volunteers' },
    })
    fireEvent.change(within(dialog).getByLabelText('Perspective'), {
      target: { value: 'Synthetic perspective: only available on weekends.' },
    })

    api.getCampaign.mockResolvedValue({
      ...CAMPAIGN,
      segments: [
        ...CAMPAIGN.segments,
        { ...CAMPAIGN.segments[0], id: 's2', name: 'Weekend Volunteers' },
      ],
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add segment' }))

    await waitFor(() =>
      expect(api.createSegment).toHaveBeenCalledWith(
        'c1',
        expect.objectContaining({ name: 'Weekend Volunteers' }),
      ),
    )
    expect(await screen.findByText('Weekend Volunteers')).toBeInTheDocument()
  })

  it('deletes a segment after confirmation', async () => {
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    api.deleteSegment.mockResolvedValue(undefined)
    renderDetail()

    await screen.findByText('Daily Transit Riders')
    fireEvent.click(screen.getByRole('button', { name: /remove daily transit riders/i }))

    const dialog = screen.getByRole('dialog')
    api.getCampaign.mockResolvedValue({ ...CAMPAIGN, segments: [], segment_count: 0 })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(api.deleteSegment).toHaveBeenCalledWith('c1', 's1'))
    expect(await screen.findByText('No audience segments yet')).toBeInTheDocument()
  })

  it('deletes the campaign after confirmation and navigates to the list', async () => {
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    api.deleteCampaign.mockResolvedValue(undefined)
    renderDetail()

    await screen.findByRole('heading', { name: CAMPAIGN.title })
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(api.deleteCampaign).toHaveBeenCalledWith('c1'))
    expect(await screen.findByText('Campaigns list page')).toBeInTheDocument()
  })

  it('navigates to the edit route when Edit is clicked', async () => {
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    renderDetail()

    await screen.findByRole('heading', { name: CAMPAIGN.title })
    fireEvent.click(screen.getByRole('link', { name: /edit/i }))
    expect(await screen.findByText('Edit page')).toBeInTheDocument()
  })
})
