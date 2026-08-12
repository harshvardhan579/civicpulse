import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import MessageStudio from '../../pages/MessageStudio'
import {
  CAMPAIGN,
  CAMPAIGN_FOUR_SEGMENTS,
  CAMPAIGN_LIST,
  CAMPAIGN_NO_SEGMENTS,
  CAMPAIGN_ONE_SEGMENT,
  CONFIG_DISABLED,
  CONFIG_FAKE,
  CONFIG_OPENAI,
  EMPTY_CAMPAIGN_LIST,
  EMPTY_RUN_LIST,
  LONG_CAMPAIGN,
  LONG_CAMPAIGN_TITLE,
  LONG_SEGMENT_NAME,
  ORDERED_RUN_LIST,
  OTHER_CAMPAIGN,
  PROTECTED_CAMPAIGN,
  RUN_LIST,
  TWO_CAMPAIGN_LIST,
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

function mockApi({
  config = CONFIG_FAKE,
  campaigns = CAMPAIGN_LIST,
  campaign = CAMPAIGN,
  runs = RUN_LIST,
} = {}) {
  api.getMessageStudioConfig.mockResolvedValue(config)
  api.listCampaigns.mockResolvedValue(campaigns)
  api.getCampaign.mockResolvedValue(campaign)
  api.listMessageRuns.mockResolvedValue(runs)
}

function renderStudio(search = '?campaign=c1') {
  return render(
    <MemoryRouter initialEntries={[`/messages${search}`]}>
      <Routes>
        <Route path="/messages" element={<MessageStudio />} />
        <Route path="/messages/runs/:runId" element={<div>Run detail page</div>} />
        <Route path="/campaigns/new" element={<div>New campaign page</div>} />
        <Route path="/campaigns/:campaignId" element={<div>Campaign detail page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Message Studio — page structure', () => {
  it('has exactly one h1 and explains what the workflow does', async () => {
    mockApi()
    renderStudio()

    const headings = await screen.findAllByRole('heading', { level: 1 })
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent('Message Studio')
    expect(screen.getByText(/critique every variant/i)).toBeInTheDocument()
    expect(screen.getByText(/at most once/i)).toBeInTheDocument()
  })

  it('groups the controls into named fieldsets in a single form', async () => {
    mockApi()
    await screen.findByText('Deterministic AI demo', undefined, { container: renderStudio().container })

    expect(document.querySelectorAll('form')).toHaveLength(1)
    expect(await screen.findByRole('group', { name: /^Campaign$/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Audience segments/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Message instructions' })).toBeInTheDocument()
  })

  it('renders only the fields the request model accepts, with its exact values', async () => {
    mockApi()
    renderStudio()

    const channel = await screen.findByLabelText('Channel')
    expect([...channel.options].map((option) => option.value)).toEqual([
      'community_update',
      'flyer_blurb',
      'faq_answer',
    ])

    const objective = screen.getByLabelText('Message objective')
    expect([...objective.options].map((option) => option.value)).toEqual([
      'explain_proposal',
      'invite_feedback',
      'answer_common_question',
    ])

    const variants = screen.getByLabelText('Variants per segment')
    expect([...variants.options].map((option) => option.value)).toEqual(['1', '2'])
    expect(variants).toHaveValue('2')

    expect(screen.getByLabelText(/Creative guidance/)).toHaveAttribute('maxlength', '500')

    // Nothing the backend would reject as an unexpected field.
    for (const forbidden of [/tone preset/i, /creativity/i, /temperature/i, /schedule/i, /send/i]) {
      expect(screen.queryByLabelText(forbidden)).not.toBeInTheDocument()
    }
  })

  it('offers no sending, publishing, export, or rich-text control', async () => {
    mockApi()
    renderStudio()
    await screen.findByLabelText('Channel')

    for (const name of [/^send/i, /publish/i, /export/i, /schedule/i, /delete/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(document.querySelector('[contenteditable]')).toBeNull()
  })
})

describe('Message Studio — provider-call disclosure', () => {
  it('states the provider-call bound the config actually reported', async () => {
    mockApi()
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    // `max_provider_calls_per_run` on MessageStudioConfigResponse, sourced from
    // MAX_PROVIDER_CALLS in app/ai/versions.py. It is a per-run bound because
    // all three stages are batched, so it does not scale with the selection.
    expect(screen.getByText(/at most 3 provider calls/)).toBeInTheDocument()
  })

  it('tracks the reported bound rather than a hardcoded number', async () => {
    mockApi({ config: { ...CONFIG_FAKE, max_provider_calls_per_run: 2 } })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    expect(screen.getByText(/at most 2 provider calls/)).toBeInTheDocument()
    expect(screen.queryByText(/at most 3 provider calls/)).not.toBeInTheDocument()
  })

  it('claims no provider-call bound before the config has reported one', async () => {
    // A resolved campaign with a still-pending config is reachable: the two
    // requests are independent. The count must not be asserted from a local
    // default in that window — an unsourced "3" is a claim we cannot support.
    api.getMessageStudioConfig.mockImplementation(() => new Promise(() => {}))
    api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    api.listMessageRuns.mockResolvedValue(RUN_LIST)
    renderStudio()

    await screen.findByLabelText(/Daily Transit Riders/)
    expect(screen.queryByText(/provider calls/)).not.toBeInTheDocument()
  })
})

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

describe('Message Studio — campaign context', () => {
  it('preselects the campaign from the query string', async () => {
    mockApi()
    renderStudio('?campaign=c1')

    await waitFor(() => expect(api.getCampaign).toHaveBeenCalledWith('c1', expect.anything()))
    expect(await screen.findByLabelText('Select a campaign')).toHaveValue('c1')
    expect(screen.getByText(CAMPAIGN.objective)).toBeInTheDocument()
  })

  it('asks for a campaign when the query string names none', async () => {
    mockApi()
    renderStudio('')

    expect(await screen.findByLabelText('Select a campaign')).toHaveValue('')
    expect(screen.getByText(/Choose a campaign above to configure a run/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /Audience segments/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Recent runs')).not.toBeInTheDocument()
  })

  it('writes the chosen campaign into the query string and refetches', async () => {
    mockApi({ campaigns: TWO_CAMPAIGN_LIST })
    api.getCampaign.mockImplementation((id) =>
      Promise.resolve(id === 'c2' ? OTHER_CAMPAIGN : CAMPAIGN),
    )
    renderStudio('?campaign=c1')

    const select = await screen.findByLabelText('Select a campaign')
    fireEvent.change(select, { target: { value: 'c2' } })

    await waitFor(() => expect(api.getCampaign).toHaveBeenCalledWith('c2', expect.anything()))
    expect(await screen.findByLabelText('Select a campaign')).toHaveValue('c2')
    expect(await screen.findByLabelText(/Riverside Evening Walkers/)).toBeInTheDocument()
    // Run history follows the campaign, not the previous selection.
    await waitFor(() => expect(api.listMessageRuns).toHaveBeenCalledWith('c2', expect.anything()))
  })

  it('drops segment selections belonging to the previous campaign', async () => {
    mockApi({ campaigns: TWO_CAMPAIGN_LIST })
    api.getCampaign.mockImplementation((id) =>
      Promise.resolve(id === 'c2' ? OTHER_CAMPAIGN : CAMPAIGN),
    )
    renderStudio('?campaign=c1')

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    expect(screen.getByText(/^2 variants$/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Select a campaign'), { target: { value: 'c2' } })

    const carried = await screen.findByLabelText(/Riverside Evening Walkers/)
    expect(carried).not.toBeChecked()
    expect(screen.getByText(/^0 variants$/)).toBeInTheDocument()
    // The other campaign's segment is gone from the document entirely, so its
    // id cannot reach a request for this campaign.
    expect(screen.queryByLabelText(/Daily Transit Riders/)).not.toBeInTheDocument()
  })

  it('keeps unrelated instructions across a campaign change', async () => {
    mockApi({ campaigns: TWO_CAMPAIGN_LIST })
    api.getCampaign.mockImplementation((id) =>
      Promise.resolve(id === 'c2' ? OTHER_CAMPAIGN : CAMPAIGN),
    )
    renderStudio('?campaign=c1')

    fireEvent.change(await screen.findByLabelText('Channel'), {
      target: { value: 'flyer_blurb' },
    })
    fireEvent.change(screen.getByLabelText(/Creative guidance/), {
      target: { value: 'Lead with the timeline.' },
    })
    fireEvent.change(screen.getByLabelText('Select a campaign'), { target: { value: 'c2' } })

    await screen.findByLabelText(/Riverside Evening Walkers/)
    expect(screen.getByLabelText('Channel')).toHaveValue('flyer_blurb')
    expect(screen.getByLabelText(/Creative guidance/)).toHaveValue('Lead with the timeline.')
  })

  it('points at campaign creation when there are no campaigns at all', async () => {
    mockApi({ campaigns: EMPTY_CAMPAIGN_LIST })
    renderStudio('')

    expect(await screen.findByText(/There are no campaigns yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /create a fictional campaign/ })).toHaveAttribute(
      'href',
      '/campaigns/new',
    )
    expect(screen.queryByLabelText('Select a campaign')).not.toBeInTheDocument()
  })

  it('shows a loading state while the campaign brief is fetched', async () => {
    api.getMessageStudioConfig.mockResolvedValue(CONFIG_FAKE)
    api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
    api.listMessageRuns.mockResolvedValue(RUN_LIST)
    api.getCampaign.mockImplementation(() => new Promise(() => {}))
    renderStudio()

    expect(await screen.findByText('Loading campaign brief…')).toBeInTheDocument()
  })

  it('never renders a raw identifier as visible copy', async () => {
    mockApi()
    renderStudio()
    await screen.findByLabelText(/Daily Transit Riders/)

    // The ids are real values in the DOM (option values, link hrefs); none of
    // them is presented to a reader as the thing's name.
    expect(screen.queryByText('c1')).not.toBeInTheDocument()
    expect(screen.queryByText('s1')).not.toBeInTheDocument()
    expect(screen.queryByText('r1')).not.toBeInTheDocument()
  })
})

describe('Message Studio — audience segments', () => {
  it('uses native checkboxes inside a labelled group', async () => {
    mockApi()
    renderStudio()

    const group = await screen.findByRole('group', { name: /Audience segments/ })
    const boxes = within(group).getAllByRole('checkbox')
    expect(boxes).toHaveLength(2)
    for (const box of boxes) {
      expect(box.tagName).toBe('INPUT')
      expect(box).toHaveAttribute('type', 'checkbox')
      expect(box).not.toBeDisabled()
    }
  })

  it('toggles a segment from the keyboard', async () => {
    mockApi()
    renderStudio()

    const box = await screen.findByLabelText(/Daily Transit Riders/)
    box.focus()
    expect(box).toHaveFocus()

    // Space on a focused checkbox is a click in the DOM event model.
    fireEvent.click(box)
    expect(box).toBeChecked()
    fireEvent.click(box)
    expect(box).not.toBeChecked()
  })

  it('handles a campaign with exactly one eligible segment', async () => {
    mockApi({ campaign: CAMPAIGN_ONE_SEGMENT })
    renderStudio('?campaign=c4')

    const group = await screen.findByRole('group', { name: /Audience segments/ })
    expect(within(group).getAllByRole('checkbox')).toHaveLength(1)

    fireEvent.click(screen.getByLabelText(/Daily Transit Riders/))
    expect(screen.getByText(/^2 variants$/)).toBeInTheDocument()
  })

  it('stops at three selections and says why', async () => {
    mockApi({ campaign: CAMPAIGN_FOUR_SEGMENTS })
    renderStudio('?campaign=c5')

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.click(screen.getByLabelText(/School-Route Safety Partners/))
    fireEvent.click(screen.getByLabelText(/Evening Shift Workers/))

    expect(screen.getByText('(3/3 selected)')).toBeInTheDocument()
    const fourth = screen.getByLabelText(/Local Small Business Owners/)
    expect(fourth).toBeDisabled()
    expect(screen.getByText(/The maximum of 3 is selected/)).toBeInTheDocument()

    // Clearing one re-enables the rest rather than stranding the selection.
    fireEvent.click(screen.getByLabelText(/Evening Shift Workers/))
    expect(screen.getByLabelText(/Local Small Business Owners/)).not.toBeDisabled()
  })

  it('enforces a lower configured maximum', async () => {
    mockApi({ config: { ...CONFIG_FAKE, max_segments_per_run: 1 } })
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    expect(screen.getByLabelText(/School-Route Safety Partners/)).toBeDisabled()
    expect(screen.getByText(/^2 variants$/)).toBeInTheDocument()
  })

  it('cannot select the same segment twice', async () => {
    mockApi()
    renderStudio()

    const box = await screen.findByLabelText(/Daily Transit Riders/)
    fireEvent.click(box)
    expect(box).toBeChecked()
    // A second activation unchecks it; there is no path that appends a
    // duplicate id, which is what the request model rejects outright.
    fireEvent.click(box)
    expect(box).not.toBeChecked()
    expect(screen.getByText(/^0 variants$/)).toBeInTheDocument()
  })

  it('directs a segmentless campaign back to its brief instead of offering a run', async () => {
    mockApi({ campaign: CAMPAIGN_NO_SEGMENTS })
    renderStudio('?campaign=c3')

    expect(await screen.findByText(/This campaign has no audience segments yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /add at least one segment/ })).toHaveAttribute(
      'href',
      '/campaigns/c3',
    )
    expect(screen.queryByRole('button', { name: /Generate and evaluate/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Channel')).not.toBeInTheDocument()
    // History for the campaign is still readable.
    expect(screen.getByText('Recent runs')).toBeInTheDocument()
  })

  it('renders long campaign and segment names in full, without truncation', async () => {
    mockApi({ campaign: LONG_CAMPAIGN })
    renderStudio('?campaign=c6')

    const segment = await screen.findByLabelText(new RegExp(LONG_SEGMENT_NAME.slice(0, 40)))
    expect(segment).toBeInTheDocument()
    expect(screen.getByText(LONG_SEGMENT_NAME)).toHaveClass('break-words')

    // The title appears in the select option, the campaign context and the
    // brief review. Every one that is rendered as prose must wrap.
    const titles = screen
      .getAllByText(LONG_CAMPAIGN_TITLE)
      .filter((node) => node.tagName !== 'OPTION')
    expect(titles.length).toBeGreaterThan(0)
    for (const title of titles) expect(title).toHaveClass('break-words')

    expect(document.querySelector('.truncate')).toBeNull()
  })
})

describe('Message Studio — brief review', () => {
  it('reads the active form values back without becoming a second form', async () => {
    mockApi()
    renderStudio()

    fireEvent.click(await screen.findByLabelText(/Daily Transit Riders/))
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'faq_answer' } })
    fireEvent.change(screen.getByLabelText('Message objective'), {
      target: { value: 'invite_feedback' },
    })

    const review = screen.getByRole('region', { name: 'Review the brief' })
    expect(within(review).getByText(CAMPAIGN.title)).toBeInTheDocument()
    expect(within(review).getByText(/Daily Transit Riders/)).toBeInTheDocument()
    expect(within(review).getByText('FAQ answer')).toBeInTheDocument()
    expect(within(review).getByText('Invite feedback')).toBeInTheDocument()
    expect(within(review).getByText(/per segment/)).toHaveTextContent('2 per segment · 2 in total')

    // Read-only: no control of any kind lives inside it.
    expect(within(review).queryAllByRole('textbox')).toHaveLength(0)
    expect(within(review).queryAllByRole('combobox')).toHaveLength(0)
    expect(within(review).queryAllByRole('checkbox')).toHaveLength(0)
    expect(within(review).queryAllByRole('button')).toHaveLength(0)
  })

  it('states the drafts are synthetic and that nothing is sent or published', async () => {
    mockApi()
    renderStudio()

    const review = await screen.findByRole('region', { name: 'Review the brief' })
    expect(within(review).getByText(/fictional synthetic/)).toBeInTheDocument()
    expect(
      within(review).getByText(/Nothing is sent, published, or delivered to anyone/),
    ).toBeInTheDocument()
  })

  it('reports an empty selection truthfully rather than guessing', async () => {
    mockApi()
    renderStudio()

    const review = await screen.findByRole('region', { name: 'Review the brief' })
    expect(within(review).getByText('None selected yet')).toBeInTheDocument()
  })

  it('shows guidance only once supplied, preserving its line breaks', async () => {
    mockApi()
    renderStudio()

    const review = await screen.findByRole('region', { name: 'Review the brief' })
    expect(within(review).queryByText('Creative guidance')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Creative guidance/), {
      target: { value: 'Lead with the timeline.\nKeep it plain.' },
    })

    expect(within(review).getByText('Creative guidance')).toBeInTheDocument()
    const rendered = within(review).getByText(/Lead with the timeline\./)
    expect(rendered).toHaveTextContent('Lead with the timeline. Keep it plain.')
    expect(rendered).toHaveClass('whitespace-pre-wrap')
    expect(rendered.innerHTML).not.toMatch(/</)
  })
})

describe('Message Studio — run history', () => {
  it('lists runs as real links in the order the API returned them', async () => {
    const response = ORDERED_RUN_LIST
    const before = response.items.map((item) => item.id)
    mockApi({ runs: response })
    renderStudio()

    const list = await screen.findByRole('list', { name: undefined })
    const links = within(screen.getByRole('heading', { name: 'Recent runs' }).parentElement)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))

    expect(links).toEqual([
      '/messages/runs/r-newest',
      '/messages/runs/r-middle',
      '/messages/runs/r-oldest',
    ])
    expect(list.tagName).toBe('OL')
    // The response array itself is untouched.
    expect(response.items.map((item) => item.id)).toEqual(before)
  })

  it('renders absolute timestamps carrying the original API value', async () => {
    mockApi({ runs: ORDERED_RUN_LIST })
    renderStudio()

    await screen.findByText('Recent runs')
    const times = document.querySelectorAll('time')
    expect(times).toHaveLength(3)
    expect(times[0]).toHaveAttribute('datetime', '2026-08-12T09:37:00Z')
    expect(times[1]).toHaveAttribute('datetime', '2026-08-11T14:05:00Z')
    expect(times[2]).toHaveAttribute('datetime', '2026-08-10T08:00:00Z')
    // Absolute, not "3 hours ago" — and a real rendered date, not the raw ISO.
    expect(times[0].textContent).toMatch(/2026/)
    expect(times[0].textContent).not.toBe('2026-08-12T09:37:00Z')
    expect(times[0]).toHaveClass('tabular')
  })

  it('labels each run truthfully and claims no approval', async () => {
    mockApi({ runs: ORDERED_RUN_LIST })
    renderStudio()

    await screen.findByText('Recent runs')
    expect(screen.getByText('Succeeded')).toBeInTheDocument()
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.getByText('Partial')).toBeInTheDocument()
    expect(screen.queryByText(/approved/i)).not.toBeInTheDocument()

    // A retry is an additional attempt, never a replacement of what came before.
    const retry = screen.getByText('Retry attempt')
    expect(retry).toHaveAttribute('title', expect.stringMatching(/earlier run is kept/))
    expect(screen.queryByText(/overwrit/i)).not.toBeInTheDocument()
  })

  it('offers no delete control and no whole-row handler', async () => {
    mockApi({ runs: ORDERED_RUN_LIST })
    renderStudio()

    await screen.findByText('Recent runs')
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
    for (const item of document.querySelectorAll('ol li')) {
      expect(item).not.toHaveAttribute('onclick')
      expect(item).not.toHaveAttribute('role')
      expect(item).not.toHaveAttribute('tabindex')
      // Exactly one interactive element per row, and it is the link.
      expect(item.querySelectorAll('a, button')).toHaveLength(1)
    }
  })

  it('uses restrained ledger copy when a campaign has no runs', async () => {
    mockApi({ runs: EMPTY_RUN_LIST })
    renderStudio()

    expect(await screen.findByText('No runs recorded for this campaign yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: undefined })).not.toBeInTheDocument()
  })

  it('shows a loading state while history is fetched', async () => {
    api.getMessageStudioConfig.mockResolvedValue(CONFIG_FAKE)
    api.listCampaigns.mockResolvedValue(CAMPAIGN_LIST)
    api.getCampaign.mockResolvedValue(CAMPAIGN)
    api.listMessageRuns.mockImplementation(() => new Promise(() => {}))
    renderStudio()

    expect(await screen.findByText('Loading run history…')).toBeInTheDocument()
  })
})

describe('Message Studio — protected showcase', () => {
  it('explains the refusal instead of offering a run it cannot start', async () => {
    mockApi({ campaign: PROTECTED_CAMPAIGN })
    renderStudio('?campaign=c7')

    expect(await screen.findByText(/Generating messages is unavailable/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Generate and evaluate/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /Audience segments/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Channel')).not.toBeInTheDocument()

    // The showcase stays fully readable.
    expect(screen.getByText(CAMPAIGN.objective)).toBeInTheDocument()
    expect(screen.getByText('Recent runs')).toBeInTheDocument()
  })
})
