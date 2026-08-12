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
    expect(await screen.findByText(/No activity yet\./)).toBeInTheDocument()
  })

  it('keeps the empty state truthful and free of an invented action', async () => {
    api.listActivity.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 })
    renderPage()
    await screen.findByText(/No activity yet\./)

    // The original explanation is retained verbatim.
    expect(
      screen.getByText(/Activity appears here as campaigns and audience segments are created/),
    ).toBeInTheDocument()
    // Nothing here suggests a failure, and no call to action is invented.
    expect(document.body.textContent).not.toMatch(/error|failed|could not|try again/i)
    expect(screen.queryByRole('button', { name: /create|add|new/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /create|add|new/i })).not.toBeInTheDocument()
  })

  it('presents the empty state as ledger prose, not a dashboard card', async () => {
    api.listActivity.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 })
    renderPage()
    const message = await screen.findByText(/No activity yet\./)
    const block = message.closest('p')

    // A paragraph at the ledger's own measure. The previous EmptyState drew a
    // dashed, bordered panel with a boxed icon — the dashboard-card language
    // this page was deliberately moved away from.
    expect(block.tagName).toBe('P')
    expect(block.querySelector('svg')).toBeNull()
    expect(block.className).not.toMatch(/rounded-(md|lg)|border-dashed/)
    // The ledger itself is absent rather than rendered empty.
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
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
