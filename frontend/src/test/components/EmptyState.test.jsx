import { render, screen } from '@testing-library/react'
import { Inbox } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import EmptyState from '../../components/EmptyState'

describe('EmptyState', () => {
  it('renders the title, description, and optional action', () => {
    render(
      <EmptyState
        icon={Inbox}
        title="No campaigns yet"
        description="Create a fictional campaign brief to get started."
        action={<button type="button">New campaign</button>}
      />,
    )
    expect(screen.getByText('No campaigns yet')).toBeInTheDocument()
    expect(screen.getByText('Create a fictional campaign brief to get started.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New campaign' })).toBeInTheDocument()
  })

  it('renders without an action', () => {
    render(<EmptyState title="No activity yet" description="Nothing has happened yet." />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
