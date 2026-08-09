import { render, screen } from '@testing-library/react'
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
