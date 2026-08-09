import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import App from '../App'
import { API_BASE_URL } from '../lib/api'

const HEALTH_PAYLOAD = {
  status: 'ok',
  service: 'civicpulse-api',
  version: '0.1.0',
}

/** Mock a successful `GET /health` response. */
function mockHealthyBackend() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => HEALTH_PAYLOAD,
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Mock a backend that cannot be reached at all. */
function mockUnreachableBackend() {
  const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('CivicPulse application shell', () => {
  it('renders the product name and subtitle', async () => {
    mockHealthyBackend()

    render(<App />)

    expect(screen.getByText('CivicPulse')).toBeInTheDocument()
    expect(
      screen.getByText('Message & Survey Intelligence'),
    ).toBeInTheDocument()
    // Let the mounted health check settle before the test ends.
    await screen.findByText(/backend connected/i)
  })

  it('renders the navigation foundation', async () => {
    mockHealthyBackend()

    render(<App />)

    await screen.findByText(/backend connected/i)
    const nav = screen.getByRole('navigation', { name: /primary/i })
    for (const label of [
      'Overview',
      'Messages',
      'Survey Data',
      'Insights',
      'Activity',
    ]) {
      expect(within(nav).getByText(label)).toBeInTheDocument()
    }
  })

  it('shows a connected indicator after a successful health response', async () => {
    const fetchMock = mockHealthyBackend()

    render(<App />)

    expect(await screen.findByText(/backend connected/i)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/health`,
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('shows an unavailable indicator when the API cannot be reached', async () => {
    mockUnreachableBackend()

    render(<App />)

    expect(await screen.findByText(/backend unavailable/i)).toBeInTheDocument()
    expect(
      screen.getByText(/could not be reached/i),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /retry/i }),
    ).toBeInTheDocument()
  })

  it('shows an unavailable indicator when the API returns an error status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ detail: 'Service unavailable.' }),
      }),
    )

    render(<App />)

    expect(await screen.findByText(/backend unavailable/i)).toBeInTheDocument()
  })

  it('renders the Phase 0 empty state without fabricated metrics', async () => {
    mockHealthyBackend()

    render(<App />)

    expect(
      screen.getByRole('heading', { name: /phase 0 — foundation ready/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/no data to show/i)).toBeInTheDocument()
    expect(await screen.findByText('civicpulse-api')).toBeInTheDocument()
  })
})
