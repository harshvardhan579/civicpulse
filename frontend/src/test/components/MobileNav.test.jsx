import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import MobileNav from '../../components/MobileNav'
import { NAV_ITEMS } from '../../lib/navigation'

describe('MobileNav', () => {
  it('is closed by default', () => {
    render(
      <MemoryRouter>
        <MobileNav />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument()
  })

  it('opens a drawer listing every navigation item', () => {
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
      'Surveys',
    ]) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument()
    }
    // No placeholders: every item in the drawer is a route you can reach.
    expect(within(nav).queryByText('Later')).not.toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Surveys' })).toHaveAttribute('href', '/surveys')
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

describe('MobileNav — Message Studio route', () => {
  it('links Messages to the active studio route in the shared source', () => {
    const messages = NAV_ITEMS.find((item) => item.label === 'Messages')
    expect(messages.to).toBe('/messages')
  })

  it('renders Messages as a reachable link, not a disabled placeholder', () => {
    render(
      <MemoryRouter>
        <MobileNav />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /menu/i }))
    const drawer = screen.getByRole('dialog')
    expect(within(drawer).getByRole('link', { name: /Messages/ })).toHaveAttribute(
      'href',
      '/messages',
    )
  })
})
