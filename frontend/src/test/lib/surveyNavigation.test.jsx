import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import MobileNav from '../../components/MobileNav'
import Sidebar from '../../components/Sidebar'
import { NAV_ITEMS } from '../../lib/navigation'
import { datasetProvenance, describeDistribution, formatConfidence, runtimeAnalyzer } from '../../lib/survey'
import {
  HUGGINGFACE_DATASET_SUMMARY,
  SUCCEEDED_DATASET_SUMMARY,
  SURVEY_CONFIG_DISABLED,
  SURVEY_CONFIG_FAKE,
  SURVEY_CONFIG_HUGGINGFACE,
} from '../fixtures/survey'

describe('Survey Intelligence navigation', () => {
  it('is a real destination, not a placeholder', () => {
    const surveys = NAV_ITEMS.find((item) => item.label === 'Surveys')
    expect(surveys).toBeDefined()
    expect(surveys.to).toBe('/surveys')
  })

  it('is reachable from the desktop sidebar', () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Surveys' })).toHaveAttribute('href', '/surveys')
  })

  it('is reachable from the mobile drawer', () => {
    render(
      <MemoryRouter>
        <MobileNav />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))

    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Surveys' })).toHaveAttribute('href', '/surveys')
  })

  it('leaves the existing destinations untouched', () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      'Overview',
      'Campaigns',
      'Activity',
      'Messages',
      'Surveys',
      'Insights',
    ])
    expect(NAV_ITEMS.find((item) => item.label === 'Messages').to).toBe('/messages')
  })
})

describe('survey presentation helpers', () => {
  describe('datasetProvenance', () => {
    it('describes a local transformer by its checkpoint', () => {
      const provenance = datasetProvenance(HUGGINGFACE_DATASET_SUMMARY)
      expect(provenance.title).toBe('Local transformer')
      expect(provenance.detail).toContain('cardiffnlp/twitter-roberta-base-sentiment-latest')
      expect(provenance.isLocalModel).toBe(true)
    })

    it('describes the deterministic analyzer without naming a model', () => {
      const provenance = datasetProvenance(SUCCEEDED_DATASET_SUMMARY)
      expect(provenance.title).toBe('Deterministic demo analyzer')
      expect(provenance.detail).toMatch(/not a trained model/)
      expect(provenance.detail).not.toMatch(/roberta|bert/i)
    })

    it('reports nothing for a dataset that has not been analysed', () => {
      expect(datasetProvenance({ analyzer_provider: null })).toBeNull()
      expect(datasetProvenance(null)).toBeNull()
    })
  })

  describe('runtimeAnalyzer', () => {
    it('is separate from stored provenance, so history is never rewritten', () => {
      // Runtime says fake; the dataset says huggingface. Both are reported
      // from their own source and never substituted for one another.
      expect(runtimeAnalyzer(SURVEY_CONFIG_FAKE).title).toBe('Deterministic demo analyzer')
      expect(datasetProvenance(HUGGINGFACE_DATASET_SUMMARY).title).toBe('Local transformer')
    })

    it('names the configured local model', () => {
      expect(runtimeAnalyzer(SURVEY_CONFIG_HUGGINGFACE).detail).toContain(
        'cardiffnlp/twitter-roberta-base-sentiment-latest',
      )
    })

    it('reports an unconfigured analyzer plainly', () => {
      expect(runtimeAnalyzer(SURVEY_CONFIG_DISABLED).title).toBe('Analyzer not configured')
    })
  })

  describe('formatConfidence', () => {
    it('renders a probability as a percentage', () => {
      expect(formatConfidence(0.9412)).toBe('94.1%')
      expect(formatConfidence(1)).toBe('100.0%')
      expect(formatConfidence(0)).toBe('0.0%')
    })

    it('renders an em dash rather than inventing a number', () => {
      expect(formatConfidence(null)).toBe('—')
      expect(formatConfidence(undefined)).toBe('—')
    })
  })

  describe('describeDistribution', () => {
    it('states singular and plural correctly', () => {
      const one = {
        positive: 1, neutral: 0, negative: 0, unlabelled: 0,
        positive_pct: 100, neutral_pct: 0, negative_pct: 0,
      }
      expect(describeDistribution(one, { total: 1 })).toBe(
        'Model sentiment across 1 response: positive 1 (100.0%), neutral 0 (0.0%), negative 0 (0.0%).',
      )
    })

    it('mentions unlabelled responses when there are any', () => {
      const partial = {
        positive: 1, neutral: 0, negative: 0, unlabelled: 2,
        positive_pct: 100, neutral_pct: 0, negative_pct: 0,
      }
      expect(describeDistribution(partial, { total: 3 })).toMatch(/and 2 not analysed/)
    })
  })
})
