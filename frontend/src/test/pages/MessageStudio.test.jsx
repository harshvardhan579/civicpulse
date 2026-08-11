import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import MessageStudio from '../../pages/MessageStudio'
import {
  CAMPAIGN,
  CAMPAIGN_LIST,
  CONFIG_DISABLED,
  CONFIG_FAKE,
  CONFIG_OPENAI,
  RUN_LIST,
} from '../fixtures/messageStudio'

vi.mock('../../lib/api', () => ({
  api: {
    getMessageStudioConfig: vi.fn(),
    listCampaigns: vi.fn(),
    getCampaign: vi.fn(),
    listMessageRuns: vi.fn(),
    createMessageRun: vi.fn(),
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

function mockApi({ config = CONFIG_FAKE, runs = RUN_LIST } = {}) {
  api.getMessageStudioConfig.mockResolvedValue(config)
  api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
  api.getCampaign.mockResolvedValue(CAMPAIGN)
  api.listMessageRuns.mockResolvedValue(runs)
}

function renderStudio(search = '?campaign=c1') {
  return render(
    <MemoryRouter initialEntries={[`/messages${search}`]}>
      <Routes>
        <Route path="/messages" element={<MessageStudio />} />
        <Route path="/messages/runs/:runId" element={<div>Run detail page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Message Studio — provider configuration', () => {
  it('labels the fake provider as a deterministic demo', async () => {
    mockApi()
    renderStudio()
    expect(await screen.findByText('Deterministic AI demo')).toBeInTheDocument()
  })

  it('labels a live provider with its model and never a key', async () => {
    mockApi({ config: CONFIG_OPENAI })
    renderStudio()
    const badge = await screen.findByText(/Live AI provider/)
    expect(badge).toHaveTextContent('gpt-4o-mini')
    expect(document.body.textContent).not.toMatch(/sk-/)
  })

  it('disables generation when unconfigured but keeps history readable', async () => {
    mockApi({ config: CONFIG_DISABLED })
    renderStudio()

    expect(await screen.findByText('AI provider not configured')).toBeInTheDocument()
    expect(screen.getByText(/The AI provider is not configured\./)).toBeInTheDocument()
    // Historical runs must remain viewable.
    expect(await screen.findByText('Recent runs')).toBeInTheDocument()
    await waitFor(() => expect(api.listMessageRuns).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /Generate and evaluate/ })).not.toBeInTheDocument()
  })
})

describe('Message Studio — launcher', () => {
  it('preselects the campaign from the query string', async () => {
    mockApi()
    renderStudio('?campaign=c1')

    await waitFor(() => expect(api.getCampaign).toHaveBeenCalledWith('c1', expect.anything()))
    expect(await screen.findByLabelText('Select a campaign')).toHaveValue('c1')
    expect(screen.getByText(CAMPAIGN.objective)).toBeInTheDocument()
  })

  it('sends the exact configured payload', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(screen.getByLabelText(/School-Route Safety Partners/))
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'faq_answer' } })
    fireEvent.change(screen.getByLabelText('Message objective'), {
      target: { value: 'invite_feedback' },
    })
    fireEvent.change(screen.getByLabelText(/Creative guidance/), {
      target: { value: 'Lead with the timeline.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Generate and evaluate/ }))

    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    expect(api.createMessageRun).toHaveBeenCalledWith('c1', {
      segment_ids: ['s1', 's2'],
      channel: 'faq_answer',
      objective: 'invite_feedback',
      variants_per_segment: 2,
      guidance: 'Lead with the timeline.',
    })
    expect(await screen.findByText('Run detail page')).toBeInTheDocument()
  })

  it('omits guidance entirely when left blank', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(screen.getByRole('button', { name: /Generate and evaluate/ }))

    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    expect(api.createMessageRun.mock.calls[0][1]).not.toHaveProperty('guidance')
  })

  it('computes the total variant count from the selection', async () => {
    mockApi()
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    expect(screen.getByText(/^2 variants$/)).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(/School-Route Safety Partners/))
    expect(screen.getByText(/^4 variants$/)).toBeInTheDocument()
  })

  it('requires at least one segment', async () => {
    mockApi()
    renderStudio()

    fireEvent.click(await screen.findByRole('button', { name: /Generate and evaluate/ }))
    expect(api.createMessageRun).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Generate and evaluate/ })).toBeDisabled()
  })

  it('enforces the maximum segment count', async () => {
    mockApi({ config: { ...CONFIG_FAKE, max_segments_per_run: 1 } })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    // The second checkbox is disabled once the limit is reached.
    expect(screen.getByLabelText(/School-Route Safety Partners/)).toBeDisabled()
    // One segment at two variants each.
    expect(screen.getByText(/^2 variants$/)).toBeInTheDocument()
  })

  it('prevents a duplicate submission while a run is in flight', async () => {
    mockApi()
    let resolveRun
    api.createMessageRun.mockImplementation(
      () => new Promise((resolve) => (resolveRun = resolve)),
    )
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(screen.getByRole('button', { name: /Generate and evaluate/ }))

    const pending = await screen.findByRole('button', { name: /Running the bounded workflow/ })
    expect(pending).toBeDisabled()
    fireEvent.click(pending)
    expect(api.createMessageRun).toHaveBeenCalledTimes(1)

    // The honest loading copy must not claim live stage updates.
    expect(screen.getByRole('status')).toHaveTextContent(/no live stage updates/i)
    resolveRun({ id: 'r-new' })
    expect(await screen.findByText('Run detail page')).toBeInTheDocument()
  })

  it('surfaces a backend validation error safely', async () => {
    mockApi()
    api.createMessageRun.mockRejectedValue(
      new Error('1 of 1 requested audience segments are not available on this campaign.'),
    )
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(screen.getByRole('button', { name: /Generate and evaluate/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('not available on this campaign')
    expect(screen.queryByText('Run detail page')).not.toBeInTheDocument()
  })

  it('states that guidance is not factual evidence', async () => {
    mockApi()
    renderStudio()
    expect(await screen.findByText(/never treated as factual evidence/i)).toBeInTheDocument()
  })
})
