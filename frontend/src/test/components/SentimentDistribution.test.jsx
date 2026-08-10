import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import SentimentDistribution from '../../components/SentimentDistribution'
import { EMPTY_BREAKDOWN } from '../fixtures/survey'

const BREAKDOWN = {
  positive: 3,
  neutral: 1,
  negative: 2,
  unlabelled: 0,
  positive_pct: 50,
  neutral_pct: 16.7,
  negative_pct: 33.3,
}

function row(label) {
  return screen.getByText(label).closest('li')
}

describe('SentimentDistribution', () => {
  it('renders the server’s counts and percentages verbatim', () => {
    render(<SentimentDistribution distribution={BREAKDOWN} total={6} />)

    expect(row('Positive')).toHaveTextContent('3')
    expect(row('Positive')).toHaveTextContent('50.0%')
    expect(row('Neutral')).toHaveTextContent('1')
    expect(row('Neutral')).toHaveTextContent('16.7%')
    expect(row('Negative')).toHaveTextContent('2')
    expect(row('Negative')).toHaveTextContent('33.3%')
  })

  it('provides a text equivalent of the bar', () => {
    render(<SentimentDistribution distribution={BREAKDOWN} total={6} />)

    expect(
      screen.getByText(
        'Model sentiment across 6 responses: positive 3 (50.0%), neutral 1 (16.7%), negative 2 (33.3%).',
      ),
    ).toBeInTheDocument()
  })

  it('names the kind of distribution it is describing', () => {
    render(<SentimentDistribution distribution={BREAKDOWN} total={6} kind="Effective" />)
    expect(screen.getByText(/^Effective sentiment across 6 responses/)).toBeInTheDocument()
  })

  it('keeps a zero class visible instead of dropping it', () => {
    render(
      <SentimentDistribution
        distribution={{ ...BREAKDOWN, negative: 0, negative_pct: 0 }}
        total={4}
      />,
    )

    expect(row('Negative')).toHaveTextContent('0')
    expect(row('Negative')).toHaveTextContent('0.0%')
  })

  it('says nothing is classified rather than dividing by zero', () => {
    render(<SentimentDistribution distribution={EMPTY_BREAKDOWN} total={0} />)

    expect(screen.getByText('No responses have been classified yet.')).toBeInTheDocument()
    expect(row('Positive')).toHaveTextContent('0')
    expect(row('Positive')).toHaveTextContent('0%')
  })

  it('states the denominator when some responses are unlabelled', () => {
    render(
      <SentimentDistribution
        distribution={{ ...BREAKDOWN, unlabelled: 2 }}
        total={8}
      />,
    )

    expect(screen.getByText(/2 responses not analysed/)).toBeInTheDocument()
    expect(screen.getByText(/Percentages use the 6 classified responses as the denominator/)).toBeInTheDocument()
  })

  it('renders nothing at all without a distribution', () => {
    const { container } = render(<SentimentDistribution distribution={null} total={0} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('pairs every class with a label and an icon, so colour is never the only cue', () => {
    render(<SentimentDistribution distribution={BREAKDOWN} total={6} />)

    for (const label of ['Positive', 'Neutral', 'Negative']) {
      const entry = row(label)
      expect(within(entry).getByText(label)).toBeInTheDocument()
      expect(entry.querySelector('svg')).not.toBeNull()
    }
  })
})
