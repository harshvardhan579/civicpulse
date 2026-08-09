import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import Dialog from '../../components/Dialog'

describe('Dialog', () => {
  it('renders nothing when closed', () => {
    render(
      <Dialog open={false} onClose={vi.fn()} title="Hidden">
        <p>content</p>
      </Dialog>,
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders the title, description, and children when open', () => {
    render(
      <Dialog open onClose={vi.fn()} title="Add segment" description="A helpful description">
        <p>Form contents</p>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Add segment')).toBeInTheDocument()
    expect(within(dialog).getByText('A helpful description')).toBeInTheDocument()
    expect(within(dialog).getByText('Form contents')).toBeInTheDocument()
  })

  it('moves focus inside the dialog on open', () => {
    render(
      <Dialog open onClose={vi.fn()} title="Add segment">
        <input aria-label="First field" />
      </Dialog>,
    )
    expect(document.activeElement).not.toBe(document.body)
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement)
  })

  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn()
    render(
      <Dialog open onClose={onClose} title="Add segment">
        <p>content</p>
      </Dialog>,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose when the backdrop is clicked', () => {
    const onClose = vi.fn()
    render(
      <Dialog open onClose={onClose} title="Add segment">
        <p>content</p>
      </Dialog>,
    )
    const [backdrop] = screen.getAllByRole('button', { name: 'Close dialog' })
    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose when the header close button is clicked', () => {
    const onClose = vi.fn()
    render(
      <Dialog open onClose={onClose} title="Add segment">
        <p>content</p>
      </Dialog>,
    )
    const [, headerCloseButton] = screen.getAllByRole('button', { name: 'Close dialog' })
    fireEvent.click(headerCloseButton)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
