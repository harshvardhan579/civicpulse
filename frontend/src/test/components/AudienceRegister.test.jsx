import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SegmentCard from '../../components/SegmentCard'

const SEGMENT = {
  id: 's1',
  name: 'Daily Transit Riders',
  perspective: 'Synthetic perspective: residents who rely on public transit for weekday trips.',
  priorities: ['Safe, direct walking paths to transit stops'],
  concerns: ['Unmarked crossings near stops during peak hours'],
  information_needs: ['When the phased work begins'],
}

/** The segment entry itself, not the nested field-list items inside it. */
function entryFor(name) {
  return screen.getByRole('heading', { name }).closest('li')
}

function renderRegister(segments, props = {}) {
  return render(
    <ul>
      {segments.map((segment) => (
        <SegmentCard
          key={segment.id}
          segment={segment}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          {...props}
        />
      ))}
    </ul>,
  )
}

describe('audience definition register', () => {
  it('exposes every implemented field of a segment', () => {
    renderRegister([SEGMENT])
    const entry = entryFor(SEGMENT.name)

    expect(within(entry).getByRole('heading', { name: SEGMENT.name })).toBeInTheDocument()
    expect(entry).toHaveTextContent(SEGMENT.perspective)
    for (const label of ['Priorities', 'Concerns', 'Information needs']) {
      expect(within(entry).getByText(label)).toBeInTheDocument()
    }
    expect(entry).toHaveTextContent(SEGMENT.priorities[0])
    expect(entry).toHaveTextContent(SEGMENT.concerns[0])
    expect(entry).toHaveTextContent(SEGMENT.information_needs[0])
  })

  it('keeps the segment name a heading, which the workflow locates it by', () => {
    renderRegister([SEGMENT])
    expect(screen.getByRole('heading', { name: SEGMENT.name })).toBeInTheDocument()
  })

  it('names repeated controls after their own segment', () => {
    renderRegister([SEGMENT, { ...SEGMENT, id: 's2', name: 'Parents of School-Age Children' }])

    // Two edit buttons on the page must not share one accessible name.
    expect(screen.getByRole('button', { name: 'Edit Daily Transit Riders' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Edit Parents of School-Age Children' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Daily Transit Riders' })).toBeInTheDocument()
  })

  it('routes each control to its own segment', () => {
    const onEdit = vi.fn()
    const onDelete = vi.fn()
    render(
      <ul>
        <SegmentCard segment={SEGMENT} onEdit={vi.fn()} onDelete={vi.fn()} />
        <SegmentCard
          segment={{ ...SEGMENT, id: 's2', name: 'Second Audience' }}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </ul>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Edit Second Audience' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Second Audience' }))
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('nests no interactive control inside another', () => {
    renderRegister([SEGMENT])
    const entry = entryFor(SEGMENT.name)
    // The row is not itself a link or button, so its two buttons are not
    // nested inside a larger interactive container.
    expect(entry.tagName).toBe('LI')
    expect(entry.closest('a, button')).toBeNull()
    expect(within(entry).getAllByRole('button')).toHaveLength(2)
  })

  it('omits mutation controls entirely when read-only', () => {
    renderRegister([SEGMENT], { readOnly: true })
    const entry = entryFor(SEGMENT.name)

    expect(within(entry).queryAllByRole('button')).toHaveLength(0)
    // The definition itself stays fully readable.
    expect(within(entry).getByRole('heading', { name: SEGMENT.name })).toBeInTheDocument()
    expect(entry).toHaveTextContent(SEGMENT.priorities[0])
  })

  it('renders long synthetic content without shortening it', () => {
    const long = {
      ...SEGMENT,
      name: 'Parents and Guardians of School-Age Children Living Along the Invented Corridor',
      perspective:
        'A deliberately long synthetic perspective describing how households along the fictional corridor experience the phased crossing work over several weeks of temporary detours.',
      priorities: ['A single, clearly signed walking route that does not change week to week'],
    }
    renderRegister([long])
    const entry = entryFor(long.name)

    expect(within(entry).getByRole('heading', { name: long.name })).toBeInTheDocument()
    expect(entry.textContent).toContain(long.perspective)
    expect(entry.textContent).toContain(long.priorities[0])
  })

  it('omits an empty field group rather than showing an empty label', () => {
    renderRegister([{ ...SEGMENT, concerns: [], information_needs: [] }])
    const entry = entryFor(SEGMENT.name)

    expect(within(entry).getByText('Priorities')).toBeInTheDocument()
    expect(within(entry).queryByText('Concerns')).not.toBeInTheDocument()
    expect(within(entry).queryByText('Information needs')).not.toBeInTheDocument()
  })

  it('stays scannable with five definitions', () => {
    const five = Array.from({ length: 5 }, (_, index) => ({
      ...SEGMENT,
      id: `s${index}`,
      name: `Synthetic audience ${index + 1}`,
    }))
    renderRegister(five)

    // Five segment entries, each with a name heading and three field labels.
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(5)
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(15)
  })

  it('does not repeat a synthetic badge on every entry', () => {
    // Every segment here is synthetic and the campaign header says so once.
    renderRegister([SEGMENT, { ...SEGMENT, id: 's2', name: 'Another audience' }])
    expect(screen.queryAllByText('Synthetic demo')).toHaveLength(0)
  })
})
