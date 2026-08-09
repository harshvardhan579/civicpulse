import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import ActivityItem from '../../components/ActivityItem'

const BASE_EVENT = {
  id: 'e1',
  event_type: 'campaign.created',
  entity_type: 'campaign',
  entity_id: 'c1',
  title: 'Campaign created',
  description: "Created fictional campaign 'Test Campaign'.",
  created_at: new Date().toISOString(),
}

function renderItem(event) {
  return render(
    <MemoryRouter>
      <ul>
        <ActivityItem event={event} />
      </ul>
    </MemoryRouter>,
  )
}

describe('ActivityItem', () => {
  it('renders the title and description', () => {
    renderItem({ ...BASE_EVENT, campaign_id: 'c1' })
    expect(screen.getByText('Campaign created')).toBeInTheDocument()
    expect(screen.getByText(BASE_EVENT.description)).toBeInTheDocument()
  })

  it('links to the campaign when campaign_id is present', () => {
    renderItem({ ...BASE_EVENT, campaign_id: 'c1' })
    expect(screen.getByRole('link', { name: 'View campaign' })).toHaveAttribute(
      'href',
      '/campaigns/c1',
    )
  })

  it('omits the campaign link for a deleted campaign (campaign_id is null)', () => {
    renderItem({
      ...BASE_EVENT,
      event_type: 'campaign.deleted',
      title: 'Campaign deleted',
      campaign_id: null,
    })
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
