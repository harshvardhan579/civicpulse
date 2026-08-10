import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import SurveyResponseCard from '../../components/SurveyResponseCard'
import { RESPONSES } from '../fixtures/survey'

const UNCORRECTED = RESPONSES[0]
const CORRECTED = {
  ...RESPONSES[1],
  human_sentiment: 'negative',
  corrected_at: '2026-08-09T11:00:00Z',
  effective_sentiment: 'negative',
}
const UNANALYSED = {
  ...RESPONSES[0],
  model_sentiment: null,
  model_confidence: null,
  effective_sentiment: null,
}

function renderCard(response, props = {}) {
  return render(
    <ul>
      <SurveyResponseCard
        response={response}
        onCorrect={vi.fn()}
        onClear={vi.fn()}
        {...props}
      />
    </ul>,
  )
}

describe('SurveyResponseCard', () => {
  it('shows the response, its row, and its segment', () => {
    renderCard(UNCORRECTED)

    expect(screen.getByText('The crossings feel safer for my kids.')).toBeInTheDocument()
    expect(screen.getByText('Row 1')).toBeInTheDocument()
    expect(screen.getByText(/Parents/)).toBeInTheDocument()
  })

  it('omits the segment line when the CSV had none', () => {
    renderCard({ ...UNCORRECTED, segment_label: null })
    expect(screen.queryByText(/^Segment:/)).not.toBeInTheDocument()
  })

  it('shows the model label with its confidence, and the effective result', () => {
    renderCard(UNCORRECTED)

    expect(screen.getByText('Model sentiment')).toBeInTheDocument()
    expect(screen.getByText('94.1% confidence')).toBeInTheDocument()
    expect(screen.getByText('Effective result')).toBeInTheDocument()
    expect(screen.queryByText('Human-reviewed')).not.toBeInTheDocument()
  })

  it('keeps the model result present and labelled after a correction', () => {
    renderCard(CORRECTED)

    const modelSlot = screen.getByText('Model sentiment').parentElement
    expect(modelSlot).toHaveTextContent('Neutral')
    expect(modelSlot).toHaveTextContent('88.0% confidence')

    const humanSlot = screen.getByText('Human-reviewed').parentElement
    expect(humanSlot).toHaveTextContent('Negative')

    expect(
      screen.getByText(/Original model result preserved. The correction changes the effective result only./),
    ).toBeInTheDocument()
  })

  it('never suggests a correction retrains the model', () => {
    renderCard(CORRECTED)
    expect(screen.queryByText(/train/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/learn/i)).not.toBeInTheDocument()
  })

  it('marks the active correction with aria-pressed', () => {
    renderCard(CORRECTED)

    expect(screen.getByRole('button', { name: 'Mark row 2 as Negative' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Mark row 2 as Neutral' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('reports the chosen sentiment to its caller', () => {
    const onCorrect = vi.fn()
    renderCard(UNCORRECTED, { onCorrect })

    fireEvent.click(screen.getByRole('button', { name: 'Mark row 1 as Negative' }))
    expect(onCorrect).toHaveBeenCalledWith('negative')
  })

  it('offers clearing only when a correction exists', () => {
    const { unmount } = renderCard(UNCORRECTED)
    expect(screen.queryByRole('button', { name: /Clear the correction/ })).not.toBeInTheDocument()
    unmount()

    const onClear = vi.fn()
    renderCard(CORRECTED, { onClear })
    fireEvent.click(screen.getByRole('button', { name: 'Clear the correction on row 2' }))
    expect(onClear).toHaveBeenCalled()
  })

  it('disables its controls and says so while saving', () => {
    renderCard(UNCORRECTED, { isSaving: true })

    expect(screen.getByRole('button', { name: 'Mark row 1 as Positive' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Saving…')
  })

  it('disables its controls while another row is saving', () => {
    renderCard(UNCORRECTED, { disabled: true })
    expect(screen.getByRole('button', { name: 'Mark row 1 as Positive' })).toBeDisabled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('offers no correction controls on an unanalysed response', () => {
    renderCard(UNANALYSED)

    expect(screen.getAllByText('Not analysed').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Mark row/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/confidence/)).not.toBeInTheDocument()
  })

  it('groups the correction controls under a label for assistive technology', () => {
    renderCard(UNCORRECTED)
    const group = screen.getByRole('group', { name: 'Correct to:' })
    expect(within(group).getAllByRole('button')).toHaveLength(3)
  })
})
