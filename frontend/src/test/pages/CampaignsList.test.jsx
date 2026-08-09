import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import CampaignsList from '../../pages/CampaignsList'

vi.mock('../../lib/api', () => ({
  api: { listCampaigns: vi.fn() },
}))

const EMPTY_PAGE = { items: [], total: 0, limit: 20, offset: 0 }

const ONE_CAMPAIGN_PAGE = {
  items: [
    {
      id: 'c1',
      title: 'Fictional Safe Routes to School Initiative',
      issue_area: 'Public infrastructure',
      jurisdiction: 'Cedar Hollow',
      status: 'ready',
      is_synthetic: true,
      segment_count: 3,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
  total: 1,
  limit: 20,
  offset: 0,
}

function renderPage() {
  return render(
    <MemoryRouter>
      <CampaignsList />
    </MemoryRouter>,
  )
}

describe('CampaignsList', () => {
  beforeEach(() => {
    api.listCampaigns.mockResolvedValue(EMPTY_PAGE)
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it('lists campaigns returned by the API', async () => {
    api.listCampaigns.mockResolvedValue(ONE_CAMPAIGN_PAGE)
    renderPage()
    expect(
      await screen.findByText('Fictional Safe Routes to School Initiative'),
    ).toBeInTheDocument()
  })

  it('shows a "no campaigns yet" empty state before any filters are applied', async () => {
    renderPage()
    expect(await screen.findByText('No campaigns yet')).toBeInTheDocument()
    // The header action and the empty state's own action both link to
    // /campaigns/new, so two matches here is expected, not ambiguous.
    expect(screen.getAllByRole('link', { name: 'New campaign' })).toHaveLength(2)
  })

  it('debounces search input, calling the API once with the settled query', async () => {
    renderPage()
    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalledTimes(1))

    const searchInput = screen.getByLabelText('Search campaigns')
    fireEvent.change(searchInput, { target: { value: 'c' } })
    fireEvent.change(searchInput, { target: { value: 'ce' } })
    fireEvent.change(searchInput, { target: { value: 'cedar' } })

    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(api.listCampaigns).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'cedar' }))
  })

  it('refetches with the selected status filter and shows filter-aware empty copy', async () => {
    renderPage()
    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalledTimes(1))

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'draft' } })

    await waitFor(() =>
      expect(api.listCampaigns).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'draft' }),
      ),
    )
    expect(await screen.findByText('No campaigns match')).toBeInTheDocument()
  })
})
