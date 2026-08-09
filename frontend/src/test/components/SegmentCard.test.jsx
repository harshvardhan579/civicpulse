import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SegmentCard from '../../components/SegmentCard'

const SEGMENT = {
  id: 's1',
  name: 'Daily Transit Riders',
  perspective: 'Synthetic perspective: residents who rely on public transit for most weekday trips.',
  priorities: ['Reliable service'],
  concerns: [],
  information_needs: ['Route change timeline'],
  is_synthetic: true,
}

describe('SegmentCard', () => {
  it('renders the name, perspective, and non-empty tag lists only', () => {
    render(<SegmentCard segment={SEGMENT} onEdit={vi.fn()} onDelete={vi.fn()} />)
    expect(screen.getByText('Daily Transit Riders')).toBeInTheDocument()
    expect(screen.getByText(SEGMENT.perspective)).toBeInTheDocument()
    expect(screen.getByText('Priorities')).toBeInTheDocument()
    expect(screen.getByText('Reliable service')).toBeInTheDocument()
    expect(screen.getByText('Information needs')).toBeInTheDocument()
    expect(screen.queryByText('Concerns')).not.toBeInTheDocument()
  })

  it('calls onEdit and onDelete from their respective buttons', () => {
    const onEdit = vi.fn()
    const onDelete = vi.fn()
    render(<SegmentCard segment={SEGMENT} onEdit={onEdit} onDelete={onDelete} />)

    fireEvent.click(screen.getByRole('button', { name: /edit daily transit riders/i }))
    expect(onEdit).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /remove daily transit riders/i }))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })
})
