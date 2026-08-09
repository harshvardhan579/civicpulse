import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import ErrorState from '../../components/ErrorState'

describe('ErrorState', () => {
  it('renders the message as an alert', () => {
    render(<ErrorState message="The CivicPulse API could not be reached." />)
    expect(screen.getByRole('alert')).toHaveTextContent('could not be reached')
  })

  it('calls onRetry when the retry button is clicked', () => {
    const onRetry = vi.fn()
    render(<ErrorState message="Something went wrong." onRetry={onRetry} />)
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders no retry button when onRetry is not provided', () => {
    render(<ErrorState message="Something went wrong." />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
