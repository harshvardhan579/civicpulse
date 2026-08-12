import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import CampaignCard from '../../components/CampaignCard'

const CAMPAIGN = {
  id: 'c1',
  title: 'Fictional Safe Routes to School Initiative',
  issue_area: 'Public infrastructure & pedestrian safety',
  jurisdiction: 'Cedar Hollow (fictional municipality)',
  status: 'ready',
  is_synthetic: true,
  segment_count: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function renderCard(campaign) {
  return render(
    <MemoryRouter>
      <CampaignCard campaign={campaign} />
    </MemoryRouter>,
  )
}

describe('CampaignCard', () => {
  it('renders the campaign summary and links to its detail page', () => {
    renderCard(CAMPAIGN)
    expect(screen.getByText(CAMPAIGN.title)).toBeInTheDocument()
    expect(screen.getByText(CAMPAIGN.issue_area)).toBeInTheDocument()
    expect(screen.getByText(CAMPAIGN.jurisdiction)).toBeInTheDocument()
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.getByText('Synthetic demo')).toBeInTheDocument()
    expect(screen.getByText('3 segments')).toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/campaigns/c1')
  })

  it('uses the singular "segment" for a count of one', () => {
    renderCard({ ...CAMPAIGN, segment_count: 1 })
    expect(screen.getByText('1 segment')).toBeInTheDocument()
  })

  it('does not show a synthetic badge when is_synthetic is false', () => {
    renderCard({ ...CAMPAIGN, is_synthetic: false })
    expect(screen.queryByText('Synthetic demo')).not.toBeInTheDocument()
  })
})
