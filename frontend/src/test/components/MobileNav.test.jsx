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
    // Two, not three: Messages became a real route in Phase 2B, leaving only
    // Survey Data and Insights as planned placeholders.
    expect(within(nav).getAllByText('Later')).toHaveLength(2)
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
