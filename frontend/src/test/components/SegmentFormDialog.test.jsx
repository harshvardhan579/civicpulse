import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SegmentFormDialog from '../../components/SegmentFormDialog'

describe('SegmentFormDialog', () => {
  it('starts blank in create mode and submits the entered values', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<SegmentFormDialog onClose={vi.fn()} onSubmit={onSubmit} />)

    expect(screen.getByRole('heading', { name: 'Add audience segment' })).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('')

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Daily Transit Riders' } })
    fireEvent.change(screen.getByLabelText('Perspective'), {
      target: { value: 'Synthetic perspective: relies on transit daily.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /add priorities/i }))
    fireEvent.change(screen.getByPlaceholderText('e.g. Reliable weekday service'), {
      target: { value: 'Reliable service' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add segment' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Daily Transit Riders',
      perspective: 'Synthetic perspective: relies on transit daily.',
      priorities: ['Reliable service'],
      concerns: [],
      information_needs: [],
    })
  })

  it('prefills fields in edit mode', () => {
    render(
      <SegmentFormDialog
        initialValues={{
          id: 's1',
          name: 'Daily Transit Riders',
          perspective: 'Synthetic perspective.',
          priorities: ['Reliable service'],
          concerns: [],
          information_needs: [],
        }}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Edit audience segment' })).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('Daily Transit Riders')
    expect(screen.getByDisplayValue('Reliable service')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
  })

  it('shows an error message when submitting fails, without closing', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('That segment could not be saved.'))
    const onClose = vi.fn()
    render(<SegmentFormDialog onClose={onClose} onSubmit={onSubmit} />)

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Daily Transit Riders' } })
    fireEvent.change(screen.getByLabelText('Perspective'), {
      target: { value: 'Synthetic perspective: relies on transit daily.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add segment' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('That segment could not be saved.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('calls onClose when Cancel is clicked', () => {
    const onClose = vi.fn()
    render(<SegmentFormDialog onClose={onClose} onSubmit={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
