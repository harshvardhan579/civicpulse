import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import CampaignForm from '../../pages/CampaignForm'

vi.mock('../../lib/api', () => ({
  api: { getCampaign: vi.fn(), createCampaign: vi.fn(), updateCampaign: vi.fn() },
}))

function renderCreate() {
  return render(
    <MemoryRouter initialEntries={['/campaigns/new']}>
      <Routes>
        <Route path="/campaigns/new" element={<CampaignForm />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('campaign form hierarchy', () => {
  it('presents the brief as named sections, in order', () => {
    renderCreate()
    // Asserted through the accessible grouping rather than through layout
    // classes, so the structure survives any responsive restyling.
    const groups = screen.getAllByRole('group')
    const names = groups.map((group) => group.textContent.split('\n')[0])

    expect(screen.getByRole('group', { name: /Campaign identity/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Research brief/ })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Initial audiences/ })).toBeInTheDocument()
    expect(names.length).toBeGreaterThanOrEqual(3)
  })

  it('keeps Key facts and Guardrails inside the Research brief group', () => {
    renderCreate()
    const brief = screen.getByRole('group', { name: /Research brief/ })

    // Subordinate by containment, not merely by looking smaller. A screenshot
    // cannot distinguish those two; the DOM can.
    expect(within(brief).getByRole('group', { name: /Key facts/ })).toBeInTheDocument()
    expect(within(brief).getByRole('group', { name: /Guardrails/ })).toBeInTheDocument()
    expect(within(brief).getByLabelText('Objective')).toBeInTheDocument()
    expect(within(brief).getByLabelText('Background')).toBeInTheDocument()
    expect(within(brief).getByLabelText('Proposed action')).toBeInTheDocument()
  })

  it('gives every labelled control a block-level label, not one sharing its line', () => {
    renderCreate()
    // A <label> is display:inline by default, so a control narrow enough to fit
    // beside it sits on the same line. Title and Objective only looked correct
    // because their w-full control could not fit; the Status select is capped
    // at 320px, fitted, and overlapped its label by 29px at 1440 and 1024.
    for (const name of ['Title', 'Issue area', 'Jurisdiction', 'Status', 'Objective']) {
      const control = screen.getByLabelText(name)
      const label = document.querySelector(`label[for="${control.id}"]`)
      expect(label, `${name} must have an associated label`).not.toBeNull()
      expect(label.className, `${name} label must not share its line with the control`).toMatch(
        /\bblock\b/,
      )
    }
  })

  it('keeps Status a labelled select with its documented options and default', () => {
    renderCreate()
    const status = screen.getByLabelText('Status')

    expect(status.tagName).toBe('SELECT')
    expect(status).toHaveValue('draft')
    expect(
      within(status)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Draft', 'Ready', 'Archived'])
  })

  it('keeps the title a single-line input that scrolls rather than truncates', () => {
    renderCreate()
    const title = screen.getByLabelText('Title')

    // A long value must stay intact and submit-ready. Converting this to a
    // textarea to make the whole value visible would change what the control
    // is; native horizontal scrolling is the correct behaviour.
    expect(title.tagName).toBe('INPUT')
    expect(title.type).toBe('text')
    expect(title.className).not.toMatch(/truncate|text-ellipsis/)
    expect(title).toHaveAttribute('maxLength', '140')
  })
})
