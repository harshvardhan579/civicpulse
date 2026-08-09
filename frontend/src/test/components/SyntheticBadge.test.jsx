import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import SyntheticBadge from '../../components/SyntheticBadge'

describe('SyntheticBadge', () => {
  it('renders the default label', () => {
    render(<SyntheticBadge />)
    expect(screen.getByText('Synthetic demo')).toBeInTheDocument()
  })

  it('renders a custom label when provided', () => {
    render(<SyntheticBadge label="Synthetic data" />)
    expect(screen.getByText('Synthetic data')).toBeInTheDocument()
  })
})
