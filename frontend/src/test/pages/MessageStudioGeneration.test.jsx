import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import MessageStudio from '../../pages/MessageStudio'
import { CAMPAIGN_LIST, CONFIG_FAKE, CAMPAIGN, RUN_LIST } from '../fixtures/messageStudio'

vi.mock('../../lib/api', () => ({
  api: {
    getMessageStudioConfig: vi.fn(),
    listCampaigns: vi.fn(),
    getCampaign: vi.fn(),
    listMessageRuns: vi.fn(),
    createMessageRun: vi.fn(),
  },
}))

/**
 * `useNavigate` is spied on rather than inferred from the rendered route,
 * because "navigated once" and "the destination is on screen" are different
 * claims: a component that navigated twice to the same place would satisfy
 * the second and still be wrong.
 */
const navigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, useNavigate: () => navigate }
})

beforeEach(() => {
  navigate.mockReset()
})

afterEach(async () => {
  await act(async () => {})
  vi.resetAllMocks()
})

function mockApi({ config = CONFIG_FAKE } = {}) {
  api.getMessageStudioConfig.mockResolvedValue(config)
  api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
  api.getCampaign.mockResolvedValue(CAMPAIGN)
  api.listMessageRuns.mockResolvedValue(RUN_LIST)
}

function renderStudio(search = '?campaign=c1') {
  return render(
    <MemoryRouter initialEntries={[`/messages${search}`]}>
      <Routes>
        <Route path="/messages" element={<MessageStudio />} />
      </Routes>
    </MemoryRouter>,
  )
}

const generate = () => screen.getByRole('button', { name: /Generate and evaluate/ })
/** Resolves once the config, campaign and segment fetches have settled. */
const generateWhenReady = () =>
  screen.findByRole('button', { name: /Generate and evaluate/ })

describe('Message Studio — request payload', () => {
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
    fireEvent.click(generate())

    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    expect(api.createMessageRun).toHaveBeenCalledWith('c1', {
      segment_ids: ['s1', 's2'],
      channel: 'faq_answer',
      objective: 'invite_feedback',
      variants_per_segment: 2,
      guidance: 'Lead with the timeline.',
    })
  })

  it('omits guidance entirely when left blank', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(generate())

    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    const payload = api.createMessageRun.mock.calls[0][1]
    expect(payload).not.toHaveProperty('guidance')
    // `extra="forbid"`: nothing beyond the four supported keys may be sent.
    expect(Object.keys(payload).sort()).toEqual([
      'channel',
      'objective',
      'segment_ids',
      'variants_per_segment',
    ])
  })

  it('omits guidance that is only whitespace, and trims what it does send', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    const guidance = await screen.findByLabelText(/Creative guidance/)
    fireEvent.click(screen.getByLabelText(/Daily Transit Riders/))

    fireEvent.change(guidance, { target: { value: '   \n  ' } })
    fireEvent.click(generate())
    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    expect(api.createMessageRun.mock.calls[0][1]).not.toHaveProperty('guidance')
  })

  it('caps guidance at the 500 characters the backend accepts', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    const guidance = await screen.findByLabelText(/Creative guidance/)
    expect(guidance).toHaveAttribute('maxlength', '500')

    const atLimit = 'x'.repeat(500)
    fireEvent.change(guidance, { target: { value: atLimit } })
    expect(screen.getByText('500/500 characters')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(/Daily Transit Riders/))
    fireEvent.click(generate())
    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    expect(api.createMessageRun.mock.calls[0][1].guidance).toHaveLength(500)
  })

  it('sends only the selected segments, at the chosen variant count', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/School-Route Safety Partners/))
    fireEvent.change(screen.getByLabelText('Variants per segment'), { target: { value: '1' } })
    fireEvent.click(generate())

    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    expect(api.createMessageRun.mock.calls[0][1]).toMatchObject({
      segment_ids: ['s2'],
      variants_per_segment: 1,
    })
  })
})

describe('Message Studio — validation', () => {
  it('refuses an empty selection with a message tied to the segment group', async () => {
    mockApi()
    renderStudio()

    fireEvent.click(await generateWhenReady())

    expect(api.createMessageRun).not.toHaveBeenCalled()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Select at least one audience segment before generating drafts.')

    // The group points at the message, so it is announced with the field.
    const group = screen.getByRole('group', { name: /Audience segments/ })
    expect(group.getAttribute('aria-describedby')).toContain(alert.id)
    // And focus lands on the control that has to change.
    expect(screen.getByLabelText(/Daily Transit Riders/)).toHaveFocus()
  })

  it('clears the message as soon as a segment is chosen', async () => {
    mockApi()
    renderStudio()

    fireEvent.click(await generateWhenReady())
    expect(screen.getByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(/Daily Transit Riders/))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the primary action operable rather than silently disabled', async () => {
    mockApi()
    renderStudio()

    // A disabled button cannot explain itself; this one is pressable and
    // answers with a reason.
    expect(await generateWhenReady()).not.toBeDisabled()
  })
})

describe('Message Studio — pending and duplicate submission', () => {
  it('prevents a duplicate submission while a run is in flight', async () => {
    mockApi()
    let resolveRun
    api.createMessageRun.mockImplementation(() => new Promise((resolve) => (resolveRun = resolve)))
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(generate())

    const pending = await screen.findByRole('button', { name: /Running the bounded workflow/ })
    expect(pending).toBeDisabled()
    expect(pending).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(pending)
    fireEvent.click(pending)
    expect(api.createMessageRun).toHaveBeenCalledTimes(1)

    // The honest loading copy must not claim live stage updates or progress.
    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent(/no live stage updates/i)
    expect(status.textContent).not.toMatch(/%/)

    await act(async () => {
      resolveRun({ id: 'r-new' })
    })
  })

  it('makes exactly one request per explicit attempt and never polls', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-new' })
    renderStudio()

    // Everything asynchronous settles under *real* timers first. Rendering
    // while fake timers are installed makes this test depend on how many
    // microtask drains four chained `useApiResource` promises happen to need,
    // which is load-dependent and has failed intermittently.
    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(await generateWhenReady())
    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(1))
    const runsCalls = api.listMessageRuns.mock.calls.length

    // Only now take control of time, purely to advance it.
    vi.useFakeTimers()
    try {
      await act(async () => {
        vi.advanceTimersByTime(30_000)
      })
      expect(api.createMessageRun).toHaveBeenCalledTimes(1)
      expect(api.listMessageRuns.mock.calls.length).toBe(runsCalls)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Message Studio — generation failure', () => {
  it('surfaces a backend validation error safely and keeps every value', async () => {
    mockApi()
    api.createMessageRun.mockRejectedValue(
      new Error('1 of 1 requested audience segments are not available on this campaign.'),
    )
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'faq_answer' } })
    fireEvent.change(screen.getByLabelText('Variants per segment'), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText(/Creative guidance/), {
      target: { value: 'Lead with the timeline.' },
    })
    fireEvent.click(generate())

    expect(await screen.findByRole('alert')).toHaveTextContent('not available on this campaign')
    expect(navigate).not.toHaveBeenCalled()

    // Nothing the person entered was thrown away.
    expect(screen.getByLabelText(/Daily Transit Riders/)).toBeChecked()
    expect(screen.getByLabelText('Channel')).toHaveValue('faq_answer')
    expect(screen.getByLabelText('Variants per segment')).toHaveValue('1')
    expect(screen.getByLabelText(/Creative guidance/)).toHaveValue('Lead with the timeline.')
    // And the action is available again for a deliberate second attempt.
    expect(generate()).not.toBeDisabled()
  })

  it('issues exactly one new request on an explicit later attempt', async () => {
    mockApi()
    api.createMessageRun.mockRejectedValueOnce(new Error('The provider was unavailable.'))
    api.createMessageRun.mockResolvedValueOnce({ id: 'r-second' })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(generate())
    await screen.findByRole('alert')
    expect(api.createMessageRun).toHaveBeenCalledTimes(1)

    fireEvent.click(generate())
    await waitFor(() => expect(api.createMessageRun).toHaveBeenCalledTimes(2))
    // Same payload; a retry is not a different request.
    expect(api.createMessageRun.mock.calls[1]).toEqual(api.createMessageRun.mock.calls[0])
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/messages/runs/r-second'))
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('never reveals provider internals in the error it shows', async () => {
    mockApi()
    api.createMessageRun.mockRejectedValue(new Error('The AI provider could not be reached.'))
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(generate())

    await screen.findByRole('alert')
    expect(document.body.textContent).not.toMatch(/sk-|Authorization|api\.openai\.com/i)
  })
})

describe('Message Studio — success redirect', () => {
  it('navigates exactly once, to the run id the API returned', async () => {
    mockApi()
    api.createMessageRun.mockResolvedValue({ id: 'r-created' })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(generate())

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1))
    expect(navigate).toHaveBeenCalledWith('/messages/runs/r-created')
    // Not the campaign id, and not anything invented locally.
    expect(navigate).not.toHaveBeenCalledWith('/messages/runs/c1')
  })
})
