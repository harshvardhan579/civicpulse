import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import StatusBadge from '../../components/StatusBadge'

describe('StatusBadge', () => {
  it.each([
    ['draft', 'Draft'],
    ['ready', 'Ready'],
    ['archived', 'Archived'],
  ])('renders the label for status "%s"', (status, label) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('falls back to the raw value for an unrecognized status', () => {
    render(<StatusBadge status="unexpected" />)
    expect(screen.getByText('unexpected')).toBeInTheDocument()
  })
})
