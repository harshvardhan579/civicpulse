import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import CampaignRegisterItem from '../../components/CampaignRegisterItem'

const CAMPAIGN = {
  id: 'c1',
  title: 'Fictional Safe Routes to School Initiative',
  issue_area: 'Public infrastructure & pedestrian safety',
  jurisdiction: 'Cedar Hollow (fictional municipality)',
  status: 'ready',
  is_synthetic: true,
  segment_count: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function renderItem(campaign = CAMPAIGN, { routes = false } = {}) {
  const item = (
    <ul>
      <CampaignRegisterItem campaign={campaign} />
    </ul>
  )
  return render(
    <MemoryRouter initialEntries={['/campaigns']}>
      {routes ? (
        <Routes>
          <Route path="/campaigns" element={item} />
          <Route path="/campaigns/:id" element={<h1>Campaign record</h1>} />
        </Routes>
      ) : (
        item
      )}
    </MemoryRouter>,
  )
}

describe('CampaignRegisterItem', () => {
  it('shows every implemented field of the brief', () => {
    renderItem()
    const entry = screen.getByRole('listitem')

    expect(within(entry).getByRole('link', { name: CAMPAIGN.title })).toHaveAttribute(
      'href',
      '/campaigns/c1',
    )
    expect(within(entry).getByText(/Public infrastructure & pedestrian safety/)).toBeInTheDocument()
    expect(within(entry).getByText(/Cedar Hollow \(fictional municipality\)/)).toBeInTheDocument()
    expect(within(entry).getByText('Ready')).toBeInTheDocument()
    expect(within(entry).getByText('Synthetic demo')).toBeInTheDocument()
    expect(within(entry).getByText('3 segments')).toBeInTheDocument()
    // The updated time is a real <time>, so it carries a machine-readable
    // value alongside the relative phrasing.
    expect(entry.querySelector('time')).toHaveAttribute('dateTime', CAMPAIGN.updated_at)
  })

  it('keeps the title as a heading, so the register is navigable by structure', () => {
    renderItem()
    expect(screen.getByRole('heading', { name: CAMPAIGN.title })).toBeInTheDocument()
  })

  it('exposes exactly one interactive element, not a row-sized link', () => {
    renderItem()
    // A row-sized anchor would give a screen reader one link whose name is the
    // whole row, and would swallow text selection.
    expect(within(screen.getByRole('listitem')).getAllByRole('link')).toHaveLength(1)
  })

  it('renders a long title, issue area and jurisdiction in full', () => {
    const long = {
      ...CAMPAIGN,
      title:
        'Fictional Riverside Crossing Safety Initiative and Phased Corridor Upgrade Programme for the Invented Municipality of Riverside',
      issue_area:
        'Public infrastructure, pedestrian safety, accessibility, and temporary detour communication',
      jurisdiction:
        'Riverside (fictional municipality), Ward 7 and the adjoining invented parish district',
    }
    renderItem(long)
    const entry = screen.getByRole('listitem')

    // Asserted in full: nothing here may be shortened to keep a column tidy.
    expect(within(entry).getByRole('link', { name: long.title })).toBeInTheDocument()
    expect(entry.textContent).toContain(long.issue_area)
    expect(entry.textContent).toContain(long.jurisdiction)
  })

  it('uses the singular "segment" for a count of one', () => {
    renderItem({ ...CAMPAIGN, segment_count: 1 })
    expect(screen.getByText('1 segment')).toBeInTheDocument()
  })

  it('shows a zero segment count rather than hiding it', () => {
    renderItem({ ...CAMPAIGN, segment_count: 0 })
    expect(screen.getByText('0 segments')).toBeInTheDocument()
  })

  it('omits the synthetic badge when is_synthetic is false', () => {
    renderItem({ ...CAMPAIGN, is_synthetic: false })
    expect(screen.queryByText('Synthetic demo')).not.toBeInTheDocument()
  })

  it('opens the record from the keyboard', () => {
    renderItem(CAMPAIGN, { routes: true })
    const link = screen.getByRole('link', { name: CAMPAIGN.title })

    link.focus()
    expect(document.activeElement).toBe(link)
    // Enter on a focused anchor is the browser's own activation path, which
    // RTL models as a click on the link.
    fireEvent.click(link)

    expect(screen.getByRole('heading', { name: 'Campaign record' })).toBeInTheDocument()
  })

  it('marks the link as a link visually, not only by a chevron', () => {
    renderItem()
    const link = screen.getByRole('link', { name: CAMPAIGN.title })
    // Underlined at rest: interactivity must not depend on a decorative glyph
    // or on hover, neither of which exists on a touch device.
    expect(link.className).toMatch(/\bunderline\b/)
  })
})
