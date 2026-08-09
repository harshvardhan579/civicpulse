import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import ActivityPage from '../../pages/ActivityPage'

vi.mock('../../lib/api', () => ({
  api: { listActivity: vi.fn() },
}))

afterEach(() => {
  vi.resetAllMocks()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <ActivityPage />
    </MemoryRouter>,
  )
}

describe('ActivityPage', () => {
  it('renders events returned by the API', async () => {
    api.listActivity.mockResolvedValue({
      items: [
        {
          id: 'e1',
          campaign_id: 'c1',
          event_type: 'campaign.created',
          entity_type: 'campaign',
          entity_id: 'c1',
          title: 'Campaign created',
          description: "Created fictional campaign 'Test'.",
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    })
    renderPage()
    expect(await screen.findByText('Campaign created')).toBeInTheDocument()
  })

  it('shows an empty state when there is no activity', async () => {
    api.listActivity.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 })
    renderPage()
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
  })

  it('refetches with the selected event-type filter', async () => {
    api.listActivity.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 })
    renderPage()
    await waitFor(() => expect(api.listActivity).toHaveBeenCalledTimes(1))

    fireEvent.change(screen.getByLabelText('Filter by event type'), {
      target: { value: 'campaign.deleted' },
    })

    await waitFor(() =>
      expect(api.listActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({ eventType: 'campaign.deleted' }),
      ),
    )
  })
})
