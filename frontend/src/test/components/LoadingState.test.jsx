import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import LoadingState from '../../components/LoadingState'

describe('LoadingState', () => {
  it('renders a status region with the default label', () => {
    render(<LoadingState />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
  })

  it('renders a custom label', () => {
    render(<LoadingState label="Loading campaigns…" />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading campaigns…')
  })
})
