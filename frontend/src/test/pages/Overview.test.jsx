import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import Overview from '../../pages/Overview'

vi.mock('../../lib/api', () => ({
  api: { getOverview: vi.fn() },
}))

const OVERVIEW_PAYLOAD = {
  total_campaigns: 2,
  draft_campaigns: 1,
  ready_campaigns: 1,
  archived_campaigns: 0,
  total_audience_segments: 5,
  recent_campaigns: [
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
  recent_activity: [
    {
      id: 'e1',
      campaign_id: 'c1',
      event_type: 'campaign.created',
      entity_type: 'campaign',
      entity_id: 'c1',
      title: 'Campaign created',
      description: "Created fictional campaign 'Fictional Safe Routes to School Initiative'.",
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
}

afterEach(() => {
  vi.resetAllMocks()
})

function renderOverview() {
  return render(
    <MemoryRouter>
      <Overview />
    </MemoryRouter>,
  )
}

describe('Overview', () => {
  it('renders computed stats, recent campaigns, and recent activity', async () => {
    api.getOverview.mockResolvedValue(OVERVIEW_PAYLOAD)
    renderOverview()

    expect(
      await screen.findByText('Fictional Safe Routes to School Initiative'),
    ).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
    expect(screen.getByText('Campaign created')).toBeInTheDocument()
  })

  it('shows empty states when there is no data yet', async () => {
    api.getOverview.mockResolvedValue({
      ...OVERVIEW_PAYLOAD,
      total_campaigns: 0,
      recent_campaigns: [],
      recent_activity: [],
    })
    renderOverview()

    expect(await screen.findByText('No campaigns yet')).toBeInTheDocument()
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
  })

  it('shows an error with a retry action when the request fails', async () => {
    api.getOverview.mockRejectedValue(new Error('The CivicPulse API could not be reached.'))
    renderOverview()

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be reached')
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })
})

describe('Overview as an operational index', () => {
  it('presents exactly the five computed figures, and no others', async () => {
    api.getOverview.mockResolvedValue(OVERVIEW_PAYLOAD)
    renderOverview()
    await screen.findByRole('heading', { name: 'Overview' })

    const figures = screen.getAllByRole('definition')
    const labels = screen.getAllByRole('term').map((term) => term.textContent)

    expect(labels).toEqual([
      'Total campaigns',
      'Draft',
      'Ready',
      'Archived',
      'Audience segments',
    ])
    expect(figures.map((figure) => figure.textContent)).toEqual(['2', '1', '1', '0', '5'])
  })

  it('renders a zero figure as a readable number rather than hiding it', async () => {
    api.getOverview.mockResolvedValue({
      ...OVERVIEW_PAYLOAD,
      total_campaigns: 0,
      draft_campaigns: 0,
      ready_campaigns: 0,
      archived_campaigns: 0,
      total_audience_segments: 0,
      recent_campaigns: [],
      recent_activity: [],
    })
    renderOverview()
    await screen.findByRole('heading', { name: 'Overview' })

    const figures = screen.getAllByRole('definition')
    expect(figures).toHaveLength(5)
    for (const figure of figures) expect(figure).toHaveTextContent('0')
  })

  it('states no trend, comparison, or projection anywhere', async () => {
    api.getOverview.mockResolvedValue(OVERVIEW_PAYLOAD)
    const { container } = renderOverview()
    await screen.findByRole('heading', { name: 'Overview' })

    // The API returns counts of what is stored and nothing else. Any
    // movement language here would be invented.
    expect(container.textContent).not.toMatch(
      /trend|vs\.? last|since last|increase|decrease|growth|projected|forecast|% change|month over month/i,
    )
  })

  it('keeps recent campaigns in the order the API returned them', async () => {
    const second = {
      ...OVERVIEW_PAYLOAD.recent_campaigns[0],
      id: 'c2',
      title: 'Fictional Community Cooling Access Initiative',
    }
    api.getOverview.mockResolvedValue({
      ...OVERVIEW_PAYLOAD,
      recent_campaigns: [OVERVIEW_PAYLOAD.recent_campaigns[0], second],
    })
    renderOverview()
    await screen.findByRole('heading', { name: 'Overview' })

    // Scoped to the campaigns section: recent activity renders list items too.
    const section = screen.getByRole('heading', { name: 'Recent campaigns' }).closest('section')
    const titles = within(section)
      .getAllByRole('listitem')
      .map((entry) => within(entry).queryByRole('link')?.textContent)
    expect(titles.filter(Boolean)).toEqual([
      'Fictional Safe Routes to School Initiative',
      'Fictional Community Cooling Access Initiative',
    ])
  })

  it('offers a View all route for each section', async () => {
    api.getOverview.mockResolvedValue(OVERVIEW_PAYLOAD)
    renderOverview()
    await screen.findByRole('heading', { name: 'Overview' })

    const viewAll = screen.getAllByRole('link', { name: 'View all' })
    expect(viewAll.map((link) => link.getAttribute('href'))).toEqual(['/campaigns', '/activity'])
  })

  it('links each recent activity entry through the existing ActivityItem', async () => {
    api.getOverview.mockResolvedValue(OVERVIEW_PAYLOAD)
    renderOverview()
    await screen.findByRole('heading', { name: 'Overview' })

    expect(
      screen.getByText(
        "Created fictional campaign 'Fictional Safe Routes to School Initiative'.",
      ),
    ).toBeInTheDocument()
  })
})
