import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import ConfirmDialog from '../../components/ConfirmDialog'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('ConfirmDialog', () => {
  it('renders the title, description, and an irreversibility notice', () => {
    render(
      <ConfirmDialog
        open
        title="Delete this campaign?"
        description="It will be removed."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Delete this campaign?')).toBeInTheDocument()
    expect(screen.getByText('It will be removed.')).toBeInTheDocument()
    expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument()
  })

  it('calls onCancel when Cancel is clicked', () => {
    const onCancel = vi.fn()
    render(
      <ConfirmDialog open title="t" description="d" onConfirm={vi.fn()} onCancel={onCancel} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('disables the confirm button while the action is in flight', async () => {
    const { promise, resolve } = deferred()
    const onConfirm = vi.fn().mockReturnValue(promise)
    render(
      <ConfirmDialog open title="t" description="d" onConfirm={onConfirm} onCancel={vi.fn()} />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()

    resolve()
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
  })

  it('shows an error and re-enables the button when onConfirm rejects', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('Could not delete.'))
    render(
      <ConfirmDialog open title="t" description="d" onConfirm={onConfirm} onCancel={vi.fn()} />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete.')
    expect(screen.getByRole('button', { name: 'Delete' })).not.toBeDisabled()
  })
})
