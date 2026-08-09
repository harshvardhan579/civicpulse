import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import App from '../App'
import { API_BASE_URL } from '../lib/api'

const HEALTH_PAYLOAD = {
  status: 'ok',
  service: 'civicpulse-api',
  version: '0.1.0',
}

const EMPTY_OVERVIEW_PAYLOAD = {
  total_campaigns: 0,
  draft_campaigns: 0,
  ready_campaigns: 0,
  archived_campaigns: 0,
  total_audience_segments: 0,
  recent_campaigns: [],
  recent_activity: [],
}

/**
 * Mock a healthy backend for both the health probe (the connection
 * indicator) and the Overview page's own `/api/v1/overview` fetch — the two
 * are independent requests, and Overview mounts by default at `/`.
 */
function mockHealthyBackend({ overview = EMPTY_OVERVIEW_PAYLOAD } = {}) {
  const fetchMock = vi.fn((url) => {
    const payload = String(url).includes('/api/v1/overview') ? overview : HEALTH_PAYLOAD
    return Promise.resolve({ ok: true, status: 200, json: async () => payload })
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
    expect(screen.getByText('Message & Survey Intelligence')).toBeInTheDocument()
    // Let the mounted health check settle before the test ends.
    await screen.findByText(/backend connected/i)
  })

  it('discloses synthetic data without claiming data this phase does not hold', async () => {
    mockHealthyBackend()

    render(<App />)

    await screen.findByText(/backend connected/i)
    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent(
      /All campaign briefs and audience segments are fictional and synthetic\./i,
    )
    expect(footer).toHaveTextContent(/CivicPulse contains no real voter data\./i)
    // Message generation and survey analysis are later phases; the
    // disclaimer must not describe stored data that does not exist yet.
    expect(footer).not.toHaveTextContent(/survey responses/i)
  })

  it('renders the navigation foundation, with every item reachable', async () => {
    mockHealthyBackend()

    render(<App />)

    await screen.findByText(/backend connected/i)
    const nav = screen.getByRole('navigation', { name: /primary/i })
    for (const label of [
      'Overview',
      'Campaigns',
      'Activity',
      'Messages',
      'Survey Data',
      'Insights',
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
    expect(screen.getByText(/could not be reached/i)).toBeInTheDocument()
    // Both the header indicator and the Overview page (which independently
    // fetches its own data) offer a retry when the backend is unreachable.
    expect(screen.getAllByRole('button', { name: /retry/i }).length).toBeGreaterThan(0)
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

  it('renders the Overview page using only numbers the API actually returned', async () => {
    mockHealthyBackend({
      overview: { ...EMPTY_OVERVIEW_PAYLOAD, total_campaigns: 7, total_audience_segments: 19 },
    })

    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Overview', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('7')).toBeInTheDocument()
    expect(screen.getByText('19')).toBeInTheDocument()
    expect(screen.getByText('No campaigns yet')).toBeInTheDocument()
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
  })
})
