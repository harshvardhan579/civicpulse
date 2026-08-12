import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

describe('CampaignsList as a brief register', () => {
  const page = (items, total = items.length, offset = 0) => ({ items, total, limit: 20, offset })
  const campaign = (over) => ({ ...ONE_CAMPAIGN_PAGE.items[0], ...over })

  it('shows every implemented field for each brief', async () => {
    api.listCampaigns.mockResolvedValue(ONE_CAMPAIGN_PAGE)
    renderPage()

    const entry = await screen.findByRole('listitem')
    expect(within(entry).getByRole('link', { name: /Safe Routes/ })).toHaveAttribute(
      'href',
      '/campaigns/c1',
    )
    expect(entry).toHaveTextContent('Public infrastructure')
    expect(entry).toHaveTextContent('Cedar Hollow')
    expect(within(entry).getByText('Ready')).toBeInTheDocument()
    expect(within(entry).getByText('Synthetic demo')).toBeInTheDocument()
    expect(within(entry).getByText('3 segments')).toBeInTheDocument()
    expect(entry.querySelector('time')).toBeTruthy()
  })

  it('reads as a register even with a single result', async () => {
    api.listCampaigns.mockResolvedValue(ONE_CAMPAIGN_PAGE)
    renderPage()

    await screen.findByRole('listitem')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText(/Showing/)).toHaveTextContent('1')
  })

  it('combines a search term and a status filter in one request', async () => {
    api.listCampaigns.mockResolvedValue(page([]))
    renderPage()
    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalled())

    fireEvent.change(screen.getByLabelText('Search campaigns'), { target: { value: 'cedar' } })
    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'draft' } })

    await waitFor(() =>
      expect(api.listCampaigns).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'cedar', status: 'draft' }),
      ),
    )
  })

  it('returns to the first page when a filter changes', async () => {
    api.listCampaigns.mockResolvedValue(page([campaign()], 40, 20))
    renderPage()
    await screen.findByRole('listitem')

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'ready' } })

    await waitFor(() =>
      expect(api.listCampaigns).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'ready', offset: 0 }),
      ),
    )
  })

  it('states an accurate showing count across a page boundary', async () => {
    api.listCampaigns.mockResolvedValue(page([campaign(), campaign({ id: 'c2' })], 42, 20))
    renderPage()

    await screen.findAllByRole('listitem')
    // The range comes from offset/limit/total, not from how many items this
    // particular response happened to carry — so page 2 of a 42-row result
    // reads 21–40 regardless.
    expect(screen.getByText(/Showing/)).toHaveTextContent('Showing 21–40 of 42')
    expect(screen.getByText(/Showing/)).toHaveTextContent('Page 2 of 3')
  })

  it('shows a filter-aware empty state without dropping the toolbar', async () => {
    api.listCampaigns.mockResolvedValue(page([]))
    renderPage()
    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalled())

    fireEvent.change(screen.getByLabelText('Search campaigns'), { target: { value: 'zzz' } })

    expect(await screen.findByText('No campaigns match')).toBeInTheDocument()
    // The search field must survive its own empty result, or the query cannot
    // be corrected without a reload.
    expect(screen.getByLabelText('Search campaigns')).toHaveValue('zzz')
  })

  it('renders long synthetic content without shortening it', async () => {
    const long = campaign({
      title:
        'Fictional Riverside Crossing Safety Initiative and Phased Corridor Upgrade Programme',
      issue_area: 'Public infrastructure, pedestrian safety, and temporary detour communication',
      jurisdiction: 'Riverside (fictional municipality), Ward 7 and the adjoining parish district',
    })
    api.listCampaigns.mockResolvedValue(page([long]))
    renderPage()

    const entry = await screen.findByRole('listitem')
    expect(within(entry).getByRole('link', { name: long.title })).toBeInTheDocument()
    expect(entry.textContent).toContain(long.issue_area)
    expect(entry.textContent).toContain(long.jurisdiction)
  })

  it('keeps the search field labelled independently of its placeholder', async () => {
    api.listCampaigns.mockResolvedValue(page([]))
    renderPage()
    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalled())

    // A placeholder is not an accessible name, and it is the first thing a
    // narrow viewport clips.
    const search = screen.getByLabelText('Search campaigns')
    expect(search).toHaveAttribute('placeholder')
    expect(screen.getByLabelText('Filter by status')).toBeInTheDocument()
  })
})
