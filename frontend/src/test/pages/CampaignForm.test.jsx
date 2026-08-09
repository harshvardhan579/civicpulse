import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import CampaignForm from '../../pages/CampaignForm'

vi.mock('../../lib/api', () => ({
  api: { getCampaign: vi.fn(), createCampaign: vi.fn(), updateCampaign: vi.fn() },
}))

afterEach(() => {
  vi.resetAllMocks()
})

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Fictional Neighborhood Park Renewal' },
  })
  fireEvent.change(screen.getByLabelText('Issue area'), { target: { value: 'Parks' } })
  fireEvent.change(screen.getByLabelText('Jurisdiction'), { target: { value: 'Elm Crossing' } })
  fireEvent.change(screen.getByLabelText('Objective'), {
    target: { value: 'Restore two synthetic neighborhood parks this fictional season.' },
  })
  fireEvent.change(screen.getByLabelText('Background'), {
    target: { value: 'Synthetic scenario used only for this demo, invented for testing.' },
  })
  fireEvent.change(screen.getByLabelText('Proposed action'), {
    target: { value: 'Propose a phased renovation plan for the fictional parks department.' },
  })
}

function renderCreate() {
  return render(
    <MemoryRouter initialEntries={['/campaigns/new']}>
      <Routes>
        <Route path="/campaigns/new" element={<CampaignForm />} />
        <Route path="/campaigns" element={<div>Campaigns list page</div>} />
        <Route path="/campaigns/:campaignId" element={<div>Detail page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Click "Add audience segment", appending one blank draft. */
function addSegment() {
  fireEvent.click(screen.getByRole('button', { name: /^add audience segment/i }))
}

/**
 * Fill the draft segment currently shown at `position` (1-based, matching the
 * on-screen numbering). Every argument is optional so a test can deliberately
 * leave a segment incomplete.
 */
function fillSegment(position, { name, perspective, priorities = [], concerns = [], needs = [] }) {
  if (name !== undefined) {
    fireEvent.change(screen.getByLabelText(`Segment ${position} name`), {
      target: { value: name },
    })
  }
  if (perspective !== undefined) {
    fireEvent.change(screen.getByLabelText(`Segment ${position} perspective`), {
      target: { value: perspective },
    })
  }
  for (const [listLabel, values] of [
    ['priorities', priorities],
    ['concerns', concerns],
    ['information needs', needs],
  ]) {
    values.forEach((value, index) => {
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`^add segment ${position} ${listLabel}`, 'i') }),
      )
      fireEvent.change(
        screen.getByLabelText(`Segment ${position} ${listLabel} entry ${index + 1}`),
        { target: { value } },
      )
    })
  }
}

function submitCreate() {
  fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }))
}

/** The `segments` array of the single createCampaign call the test made. */
function submittedSegments() {
  return api.createCampaign.mock.calls[0][0].segments
}

describe('CampaignForm (create)', () => {
  it('submits the entered fields with draft status and navigates to the new campaign', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    fillRequiredFields()
    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }))

    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    expect(api.createCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Fictional Neighborhood Park Renewal',
        status: 'draft',
        key_facts: [],
        guardrails: [],
      }),
    )
    expect(await screen.findByText('Detail page')).toBeInTheDocument()
  })

  it('shows an error and does not navigate when the API rejects', async () => {
    api.createCampaign.mockRejectedValue(new Error('title: field required'))
    renderCreate()

    fillRequiredFields()
    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('title: field required')
    expect(screen.queryByText('Detail page')).not.toBeInTheDocument()
  })

  it('prevents a second submission while the first is still in flight', async () => {
    let resolveCreate
    api.createCampaign.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        }),
    )
    renderCreate()

    fillRequiredFields()
    submitCreate()

    const pendingButton = await screen.findByRole('button', { name: 'Saving…' })
    expect(pendingButton).toBeDisabled()
    fireEvent.click(pendingButton)

    expect(api.createCampaign).toHaveBeenCalledTimes(1)
    resolveCreate({ id: 'new-id' })
    expect(await screen.findByText('Detail page')).toBeInTheDocument()
  })

  it('returns to the campaigns list when Cancel is clicked', () => {
    renderCreate()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Campaigns list page')).toBeInTheDocument()
  })
})

describe('CampaignForm (create) — initial audience segments', () => {
  it('starts with no segments and omits the field entirely when none are added', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    expect(screen.queryByLabelText('Segment 1 name')).not.toBeInTheDocument()

    fillRequiredFields()
    submitCreate()

    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    // Not `segments: []` — a campaign created without initial segments sends
    // exactly the request it sent before this section existed.
    expect(api.createCampaign.mock.calls[0][0]).not.toHaveProperty('segments')
  })

  it('serializes one complete segment without any server-owned field', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    fillRequiredFields()
    addSegment()
    fillSegment(1, {
      name: 'Daily Transit Riders',
      perspective: 'Synthetic perspective: relies on transit for most weekday trips.',
    })
    submitCreate()

    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    expect(submittedSegments()).toEqual([
      {
        name: 'Daily Transit Riders',
        perspective: 'Synthetic perspective: relies on transit for most weekday trips.',
        priorities: [],
        concerns: [],
        information_needs: [],
      },
    ])
    // The draft's client-side identity, and every field the server owns, stay
    // out of the request.
    for (const forbidden of ['id', 'campaign_id', 'is_synthetic', 'created_at', 'updated_at']) {
      expect(submittedSegments()[0]).not.toHaveProperty(forbidden)
    }
  })

  it('serializes several segments in the order they appear', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    fillRequiredFields()
    addSegment()
    fillSegment(1, { name: 'Evening Commuters', perspective: 'Synthetic perspective: travels after dark.' })
    addSegment()
    fillSegment(2, { name: 'Local Shop Owners', perspective: 'Synthetic perspective: depends on foot traffic.' })
    addSegment()
    fillSegment(3, { name: 'School Families', perspective: 'Synthetic perspective: walks the school route daily.' })
    submitCreate()

    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    expect(submittedSegments().map((segment) => segment.name)).toEqual([
      'Evening Commuters',
      'Local Shop Owners',
      'School Families',
    ])
  })

  it('carries each segment’s priorities, concerns, and information needs', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    fillRequiredFields()
    addSegment()
    fillSegment(1, {
      name: 'Evening Commuters',
      perspective: 'Synthetic perspective: travels the corridor after dark.',
      priorities: ['Well-lit crossings', 'Reliable weekday service'],
      concerns: ['Dark stretches near transit stops'],
      needs: ['Timeline for lighting upgrades'],
    })
    submitCreate()

    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    expect(submittedSegments()[0]).toMatchObject({
      priorities: ['Well-lit crossings', 'Reliable weekday service'],
      concerns: ['Dark stretches near transit stops'],
      information_needs: ['Timeline for lighting upgrades'],
    })
  })

  it('removes the segment that was targeted, not the one at that position', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    fillRequiredFields()
    for (const [index, name] of ['First Segment', 'Second Segment', 'Third Segment'].entries()) {
      addSegment()
      fillSegment(index + 1, { name, perspective: `Synthetic perspective number ${index + 1}.` })
    }

    fireEvent.click(screen.getByRole('button', { name: 'Remove audience segment 2' }))

    // The third segment keeps its own values after moving up a position —
    // proof the drafts are keyed by identity, not by index.
    expect(screen.getByLabelText('Segment 1 name')).toHaveValue('First Segment')
    expect(screen.getByLabelText('Segment 2 name')).toHaveValue('Third Segment')
    expect(screen.queryByLabelText('Segment 3 name')).not.toBeInTheDocument()

    submitCreate()
    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    expect(submittedSegments().map((segment) => segment.name)).toEqual([
      'First Segment',
      'Third Segment',
    ])
  })

  it('permits five segments and refuses a sixth', async () => {
    api.createCampaign.mockResolvedValue({ id: 'new-id' })
    renderCreate()

    fillRequiredFields()
    for (let position = 1; position <= 5; position += 1) {
      addSegment()
      fillSegment(position, {
        name: `Synthetic Segment ${position}`,
        perspective: `Synthetic perspective number ${position} for this fictional brief.`,
      })
    }

    const addButton = screen.getByRole('button', { name: /^add audience segment/i })
    expect(addButton).toHaveAccessibleName(/\(5\/5\)/)
    expect(addButton).toBeDisabled()

    fireEvent.click(addButton)
    expect(screen.queryByLabelText('Segment 6 name')).not.toBeInTheDocument()

    submitCreate()
    await waitFor(() => expect(api.createCampaign).toHaveBeenCalledTimes(1))
    expect(submittedSegments()).toHaveLength(5)
  })

  it('blocks submission and names the segment when one is incomplete', async () => {
    renderCreate()

    fillRequiredFields()
    addSegment()
    fillSegment(1, { name: 'Complete Segment', perspective: 'Synthetic perspective, fully filled in.' })
    addSegment()
    fillSegment(2, { name: 'Missing Its Perspective' })
    submitCreate()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Audience segment 2 needs both a name and a perspective/i,
    )
    expect(api.createCampaign).not.toHaveBeenCalled()
    // The partially filled draft is still on screen to be fixed, not dropped.
    expect(screen.getByLabelText('Segment 2 name')).toHaveValue('Missing Its Perspective')
  })

  it('blocks submission and identifies both positions when two names collide', async () => {
    renderCreate()

    fillRequiredFields()
    addSegment()
    fillSegment(1, { name: 'Evening Commuters', perspective: 'Synthetic perspective: travels after dark.' })
    addSegment()
    fillSegment(2, { name: 'Local Shop Owners', perspective: 'Synthetic perspective: depends on foot traffic.' })
    addSegment()
    // Same name in different casing — exactly what the API's case-insensitive
    // uniqueness constraint would reject, caught before the round trip.
    fillSegment(3, { name: 'evening commuters', perspective: 'Synthetic perspective: a duplicate name.' })
    submitCreate()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Audience segments 1 and 3 are both named/i,
    )
    expect(api.createCampaign).not.toHaveBeenCalled()
  })

  it('keeps a server rejection visible without discarding the entered segments', async () => {
    api.createCampaign.mockRejectedValue(
      new Error('segments.0.perspective: String should have at least 10 characters'),
    )
    renderCreate()

    fillRequiredFields()
    addSegment()
    fillSegment(1, { name: 'Evening Commuters', perspective: 'Too short.' })
    submitCreate()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'segments.0.perspective: String should have at least 10 characters',
    )
    expect(screen.queryByText('Detail page')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Segment 1 name')).toHaveValue('Evening Commuters')
    // Submitting is possible again once the value is corrected.
    expect(screen.getByRole('button', { name: 'Create campaign' })).toBeEnabled()
  })
})

describe('CampaignForm (edit)', () => {
  const EXISTING = {
    id: 'c1',
    title: 'Fictional Safe Routes to School Initiative',
    issue_area: 'Public infrastructure',
    jurisdiction: 'Cedar Hollow',
    objective: 'Reduce pedestrian risk on the highest-incident routes this cycle.',
    background: 'Synthetic background text describing the fictional scenario in full detail.',
    proposed_action: 'Propose a phased crosswalk and signal-timing upgrade this cycle.',
    key_facts: ['Three crossings identified'],
    guardrails: [],
    status: 'ready',
  }

  function renderEdit() {
    return render(
      <MemoryRouter initialEntries={['/campaigns/c1/edit']}>
        <Routes>
          <Route path="/campaigns/:campaignId/edit" element={<CampaignForm />} />
          <Route path="/campaigns/:campaignId" element={<div>Detail page</div>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('prefills the form from the existing campaign', async () => {
    api.getCampaign.mockResolvedValue(EXISTING)
    renderEdit()

    expect(await screen.findByLabelText('Title')).toHaveValue(EXISTING.title)
    expect(screen.getByDisplayValue('Three crossings identified')).toBeInTheDocument()
    expect(screen.getByLabelText('Status')).toHaveValue('ready')
  })

  it('submits the edited fields as a partial update', async () => {
    api.getCampaign.mockResolvedValue(EXISTING)
    api.updateCampaign.mockResolvedValue({ id: 'c1' })
    renderEdit()

    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(api.updateCampaign).toHaveBeenCalledTimes(1))
    expect(api.updateCampaign).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ title: EXISTING.title, status: 'ready' }),
    )
    expect(await screen.findByText('Detail page')).toBeInTheDocument()
  })

  it('shows a load error instead of a blank form when the campaign cannot be fetched', async () => {
    api.getCampaign.mockRejectedValue(new Error('Campaign not found.'))
    renderEdit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Campaign not found.')
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument()
  })

  it('retries the load when the retry button is clicked', async () => {
    api.getCampaign.mockRejectedValueOnce(new Error('The CivicPulse API could not be reached.'))
    renderEdit()
    await screen.findByRole('alert')

    api.getCampaign.mockResolvedValue(EXISTING)
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))

    expect(await screen.findByLabelText('Title')).toHaveValue(EXISTING.title)
  })
})
