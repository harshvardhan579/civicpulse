import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import ActivityLedger from '../../components/ActivityLedger'
import { localDayKey } from '../../lib/format'

/**
 * The ledger's contract. Every assertion here is timezone-independent: dates
 * are compared against `localDayKey`/the rendered heading rather than against
 * a hardcoded string, so the suite behaves the same on a machine set to UTC
 * and on one set to UTC-5.
 */
const event = (over) => ({
  id: 'e1',
  campaign_id: 'c1',
  event_type: 'campaign.created',
  entity_type: 'campaign',
  entity_id: 'c1',
  title: 'Campaign created',
  description: "Created fictional campaign 'Fictional Safe Routes'.",
  created_at: '2026-08-11T15:00:00Z',
  ...over,
})

function renderLedger(events) {
  return render(
    <MemoryRouter>
      <ActivityLedger events={events} />
    </MemoryRouter>,
  )
}

describe('activity ledger', () => {
  it('renders every implemented field of an event', () => {
    renderLedger([event()])
    const row = screen.getByRole('listitem')

    expect(row).toHaveTextContent('Campaign created')
    expect(row).toHaveTextContent("Created fictional campaign 'Fictional Safe Routes'.")
    expect(within(row).getByRole('link', { name: 'View campaign' })).toHaveAttribute(
      'href',
      '/campaigns/c1',
    )
  })

  it('carries the original API timestamp as the machine-readable value', () => {
    renderLedger([event()])
    const time = screen.getByRole('listitem').querySelector('time')

    expect(time).toHaveAttribute('dateTime', '2026-08-11T15:00:00Z')
    // And a visible absolute time, not only relative text.
    expect(time.textContent.trim()).not.toBe('')
    expect(time.textContent).not.toMatch(/ago|in \d/i)
  })

  it('uses an ordered list, because the sequence carries meaning', () => {
    renderLedger([event({ id: 'a' }), event({ id: 'b' })])
    expect(screen.getByRole('list').tagName).toBe('OL')
  })

  it('preserves the API order rather than re-sorting', () => {
    // Newest first, as the backend returns (created_at DESC, id DESC).
    const events = [
      event({ id: 'newest', title: 'Third', created_at: '2026-08-11T18:00:00Z' }),
      event({ id: 'middle', title: 'Second', created_at: '2026-08-11T17:00:00Z' }),
      event({ id: 'oldest', title: 'First', created_at: '2026-08-11T16:00:00Z' }),
    ]
    renderLedger(events)

    expect(screen.getAllByRole('listitem').map((row) => row.querySelector('p').textContent)).toEqual(
      ['Third', 'Second', 'First'],
    )
  })

  it('keeps equal timestamps in the order they arrived', () => {
    const stamp = '2026-08-11T15:00:00Z'
    renderLedger([
      event({ id: 'x', title: 'Arrived first', created_at: stamp }),
      event({ id: 'y', title: 'Arrived second', created_at: stamp }),
    ])

    expect(screen.getAllByRole('listitem').map((row) => row.querySelector('p').textContent)).toEqual(
      ['Arrived first', 'Arrived second'],
    )
  })

  it('does not mutate the array it was given', () => {
    const events = [
      event({ id: 'a', created_at: '2026-08-11T10:00:00Z' }),
      event({ id: 'b', created_at: '2026-08-11T18:00:00Z' }),
    ]
    const snapshot = events.map((entry) => entry.id)
    renderLedger(events)

    expect(events.map((entry) => entry.id)).toEqual(snapshot)
  })

  it('groups events falling on one calendar day under a single heading', () => {
    renderLedger([
      event({ id: 'a', created_at: '2026-08-11T15:00:00Z' }),
      event({ id: 'b', created_at: '2026-08-11T16:00:00Z' }),
    ])

    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('starts a new group when the calendar day changes', () => {
    const events = [
      event({ id: 'a', created_at: '2026-08-12T15:00:00Z' }),
      event({ id: 'b', created_at: '2026-08-10T15:00:00Z' }),
    ]
    renderLedger(events)

    const headings = screen.getAllByRole('heading', { level: 2 })
    expect(headings).toHaveLength(2)
    // Two different days produce two different headings, whatever the locale.
    expect(headings[0].textContent).not.toBe(headings[1].textContent)
  })

  it('files an event by the same local day its visible time belongs to', () => {
    // The midnight case: an instant that is one date in UTC and another
    // locally must never be filed under one while displaying the other.
    const nearMidnight = '2026-08-12T04:22:00Z'
    renderLedger([event({ created_at: nearMidnight })])

    const heading = screen.getByRole('heading', { level: 2 })
    const expectedDay = localDayKey(nearMidnight)
    const section = heading.closest('section')

    expect(section).toHaveAttribute('aria-labelledby', `activity-day-${expectedDay}`)
    // And the row's own time is derived from the same instant.
    expect(screen.getByRole('listitem').querySelector('time')).toHaveAttribute(
      'dateTime',
      nearMidnight,
    )
  })

  it('names each date group for assistive technology', () => {
    renderLedger([event()])
    const section = screen.getByRole('heading', { level: 2 }).closest('section')
    expect(section.getAttribute('aria-labelledby')).toBe(
      `activity-day-${localDayKey(event().created_at)}`,
    )
  })

  it('omits the campaign link when the relationship is gone', () => {
    // ON DELETE SET NULL: the campaign is gone but the event survives.
    renderLedger([event({ campaign_id: null, title: 'Campaign deleted' })])
    const row = screen.getByRole('listitem')

    expect(within(row).queryByRole('link')).not.toBeInTheDocument()
    // The persisted title and description still explain what happened.
    expect(row).toHaveTextContent('Campaign deleted')
    expect(row).toHaveTextContent("Created fictional campaign 'Fictional Safe Routes'.")
  })

  it('never labels a null relationship as deleted, or shows a bare id', () => {
    renderLedger([event({ campaign_id: null })])
    const row = screen.getByRole('listitem')

    // A null campaign_id does not prove deletion, so claiming it would be a
    // fabrication; and the entity id is not part of the visible contract.
    expect(row.textContent).not.toMatch(/deleted campaign|no longer exists|unavailable/i)
    expect(row.textContent).not.toContain('c1')
  })

  it('renders long content without truncating it', () => {
    const long = event({
      title: 'Campaign updated with a deliberately long synthetic event title for wrapping',
      description:
        "Updated fictional campaign 'Fictional Riverside Crossing Safety Initiative and Phased Corridor Upgrade Programme for the Invented Municipality of Riverside — Ward 7'.",
    })
    renderLedger([long])
    const row = screen.getByRole('listitem')

    expect(row).toHaveTextContent(long.title)
    expect(row).toHaveTextContent(long.description)
    expect(row.innerHTML).not.toMatch(/truncate|text-ellipsis/)
  })

  it('stays a single flat register with twenty-five events', () => {
    const many = Array.from({ length: 25 }, (_, index) =>
      event({
        id: `e${index}`,
        title: `Event ${index}`,
        created_at: `2026-08-11T${String(23 - Math.floor(index / 2)).padStart(2, '0')}:00:00Z`,
      }),
    )
    renderLedger(many)

    expect(screen.getAllByRole('listitem')).toHaveLength(25)
    // No card wrapper per event: the rows are list items, nothing more.
    expect(screen.getAllByRole('listitem').every((row) => row.tagName === 'LI')).toBe(true)
  })

  it('exposes no interactive row container', () => {
    renderLedger([event()])
    const row = screen.getByRole('listitem')

    expect(row.closest('a, button')).toBeNull()
    expect(row).not.toHaveAttribute('tabindex')
    expect(row).not.toHaveAttribute('onclick')
  })
})
