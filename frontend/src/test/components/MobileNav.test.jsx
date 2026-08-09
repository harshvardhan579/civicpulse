import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import MobileNav from '../../components/MobileNav'

describe('MobileNav', () => {
  it('is closed by default', () => {
    render(
      <MemoryRouter>
        <MobileNav />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument()
  })

  it('opens a drawer listing every navigation item, including planned ones', () => {
    render(
      <MemoryRouter>
        <MobileNav />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))

    const nav = screen.getByRole('navigation', { name: 'Primary' })
    for (const label of [
      'Overview',
      'Campaigns',
      'Activity',
      'Messages',
      'Survey Data',
      'Insights',
    ]) {
      expect(within(nav).getByText(label)).toBeInTheDocument()
    }
    expect(within(nav).getAllByText('Later')).toHaveLength(3)
  })

  it('closes the drawer after choosing a route', () => {
    render(
      <MemoryRouter>
        <MobileNav />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))
    fireEvent.click(screen.getByRole('link', { name: /campaigns/i }))
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument()
  })
})
