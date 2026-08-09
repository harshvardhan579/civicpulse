import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import Pagination from '../../components/Pagination'

describe('Pagination', () => {
  it('renders nothing when there are no items', () => {
    const { container } = render(
      <Pagination total={0} limit={20} offset={0} onOffsetChange={vi.fn()} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the current range and disables Previous on the first page', () => {
    render(<Pagination total={45} limit={20} offset={0} onOffsetChange={vi.fn()} />)
    expect(screen.getByText('1–20')).toBeInTheDocument()
    expect(screen.getByText('45')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /next/i })).not.toBeDisabled()
  })

  it('disables Next on the last page', () => {
    render(<Pagination total={45} limit={20} offset={40} onOffsetChange={vi.fn()} />)
    expect(screen.getByText('41–45')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /previous/i })).not.toBeDisabled()
  })

  it('advances and retreats by exactly one page', () => {
    const onOffsetChange = vi.fn()
    render(<Pagination total={45} limit={20} offset={20} onOffsetChange={onOffsetChange} />)

    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(onOffsetChange).toHaveBeenCalledWith(40)

    fireEvent.click(screen.getByRole('button', { name: /previous/i }))
    expect(onOffsetChange).toHaveBeenCalledWith(0)
  })

  it('never proposes a negative offset from the first page', () => {
    const onOffsetChange = vi.fn()
    render(<Pagination total={10} limit={20} offset={0} onOffsetChange={onOffsetChange} />)
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled()
  })
})
