import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../../lib/api'
import MessageRunDetail from '../../pages/MessageRunDetail'
import { CRITIQUE_DIMENSIONS } from '../../lib/messageStudio'
import { REVISED_VARIANT, run, variant } from '../fixtures/messageStudio'

vi.mock('../../lib/api', () => ({
  api: {
    getMessageRun: vi.fn(),
    reviewMessageVariant: vi.fn(),
    retryMessageRun: vi.fn(),
    // Added in Phase 4A.1: the trace resolves its campaign's protection
    // through `useCampaignProtection`.
    getCampaign: vi.fn(),
  },
}))

afterEach(async () => {
  // Flush in-flight effects before clearing mock implementations. A reset that
  // lands mid-request makes the next call return `undefined`, which surfaces
  // inside `useApiResource` as "Cannot read properties of undefined (reading
  // 'then')". It is timing-dependent, so it passed locally for weeks and only
  // failed on a CI runner.
  await act(async () => {})
  vi.resetAllMocks()
})

function renderRun(runId = 'r1') {
  return render(
    <MemoryRouter initialEntries={[`/messages/runs/${runId}`]}>
      <Routes>
        <Route path="/messages/runs/:runId" element={<MessageRunDetail />} />
        <Route path="/messages" element={<div>Studio page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The card for one variant, located by its heading. */
function variantCard(index) {
  return screen.getByRole('heading', { name: `Variant ${index}` }).closest('article')
}

// The trace resolves its campaign's protection on every render. An ordinary
// campaign by default, so the review controls stay available — these tests are
// about the trace, not about protection.
beforeEach(() => {
  api.getCampaign.mockResolvedValue({ id: 'c1', title: 'Fictional campaign', protection: 'none' })
})

describe('Message run trace', () => {
  it('renders the run header from the stored snapshot', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    expect(
      await screen.findByRole('heading', {
        name: 'Fictional Safe Routes to School Initiative',
        level: 1,
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('Succeeded')).toBeInTheDocument()
    expect(screen.getByText('3 of 3 maximum')).toBeInTheDocument()
    expect(screen.getByText('325')).toBeInTheDocument()
    expect(screen.getByText('2026.08-p1')).toBeInTheDocument()
  })

  it('labels a live-provider run with its model, and a fake run as a demo', async () => {
    api.getMessageRun.mockResolvedValue(run({ provider: 'openai', model: 'gpt-4o-mini' }))
    const { unmount } = renderRun()
    expect(await screen.findByText(/Live AI provider/)).toHaveTextContent('gpt-4o-mini')
    expect(screen.queryByText('Deterministic AI demo')).not.toBeInTheDocument()
    unmount()

    api.getMessageRun.mockResolvedValue(run())
    renderRun()
    expect(await screen.findByText('Deterministic AI demo')).toBeInTheDocument()
    expect(screen.queryByText(/Live AI provider/)).not.toBeInTheDocument()
  })

  it('renders the five bounded workflow stages', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    const trace = (await screen.findByText('Bounded AI workflow')).closest('section')
    for (const label of [
      'Generation',
      'AI critique',
      'Deterministic claim check',
      'Bounded revision',
      'Human review',
    ]) {
      expect(within(trace).getByText(label)).toBeInTheDocument()
    }
    expect(within(trace).getByText(/at most once/i)).toBeInTheDocument()
  })

  it('groups variants by their snapshotted segment name', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        variants: [
          variant(),
          variant({ id: 'v9', variant_index: 1, segment_name_snapshot: 'School-Route Partners' }),
        ],
        variant_count: 2,
      }),
    )
    renderRun()

    expect(
      await screen.findByRole('heading', { name: /Daily Transit Riders/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /School-Route Partners/ })).toBeInTheDocument()
  })

  it('shows all seven critique dimensions with their reasoning', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('tab', { name: 'AI critique' }))

    const card = variantCard(1)
    for (const dimension of CRITIQUE_DIMENSIONS) {
      expect(within(card).getByText(dimension.label)).toBeInTheDocument()
    }
    expect(within(card).getByText('Model assessment')).toBeInTheDocument()
    expect(within(card).getAllByText('Strong').length).toBeGreaterThan(0)
  })

  it('reports a clean claim check with precise wording', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('tab', { name: 'Trace' }))

    expect(
      within(variantCard(1)).getByText('No unsupported digit-based numeric/date values detected'),
    ).toBeInTheDocument()
    // Must never overclaim.
    expect(within(variantCard(1)).getByText(/is not fact checking/i)).toBeInTheDocument()
  })

  it('shows the flagged finding and preserves original alongside revision', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 2' })
    fireEvent.click(within(variantCard(2)).getByRole('tab', { name: 'Trace' }))

    const card = variantCard(2)
    expect(
      within(card).getByText('Values absent from the stored brief were detected'),
    ).toBeInTheDocument()
    expect(within(card).getByText('8,400')).toBeInTheDocument()
    // Original must remain visible after a revision.
    expect(within(card).getByText(REVISED_VARIANT.original_text)).toBeInTheDocument()
    expect(within(card).getByText(REVISED_VARIANT.revised_text)).toBeInTheDocument()
    expect(within(card).getByText(REVISED_VARIANT.revision_reason)).toBeInTheDocument()
  })
})

describe('Human review', () => {
  it('approves a variant and refetches server state', async () => {
    api.getMessageRun.mockResolvedValue(run())
    api.reviewMessageVariant.mockResolvedValue(variant({ review_status: 'approved' }))
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(api.reviewMessageVariant).toHaveBeenCalledTimes(1))
    expect(api.reviewMessageVariant).toHaveBeenCalledWith('r1', 'v1', { action: 'approve' })
    // The page refetches server state rather than guessing it; let that settle.
    await waitFor(() => expect(api.getMessageRun).toHaveBeenCalledTimes(2))
  })

  it('rejects a variant', async () => {
    api.getMessageRun.mockResolvedValue(run())
    api.reviewMessageVariant.mockResolvedValue(variant({ review_status: 'rejected' }))
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('button', { name: 'Reject' }))

    await waitFor(() => expect(api.reviewMessageVariant).toHaveBeenCalledTimes(1))
    expect(api.reviewMessageVariant).toHaveBeenCalledWith('r1', 'v1', { action: 'reject' })
    await waitFor(() => expect(api.getMessageRun).toHaveBeenCalledTimes(2))
  })

  it('edits a variant and shows that it returns to awaiting review', async () => {
    const approved = variant({ review_status: 'approved', reviewed_at: '2026-01-01T00:01:00Z' })
    api.getMessageRun.mockResolvedValueOnce(run({ variants: [approved], variant_count: 1 }))
    api.reviewMessageVariant.mockResolvedValue({})
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('button', { name: /Edit/ }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/resets this variant to/i)).toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('Message text'), {
      target: { value: 'A human rewrote this candidate to be plainer and fully synthetic.' },
    })

    // After the edit the server reports pending again.
    api.getMessageRun.mockResolvedValue(
      run({
        variants: [
          variant({
            review_status: 'pending',
            reviewed_at: null,
            human_edited_text: 'A human rewrote this candidate to be plainer and fully synthetic.',
          }),
        ],
        variant_count: 1,
      }),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save edit' }))

    await waitFor(() => expect(api.reviewMessageVariant).toHaveBeenCalledTimes(1))
    expect(api.reviewMessageVariant).toHaveBeenCalledWith('r1', 'v1', {
      action: 'edit',
      human_edited_text: 'A human rewrote this candidate to be plainer and fully synthetic.',
    })
    expect(await screen.findByText('Human edited')).toBeInTheDocument()
    expect(screen.getAllByText('Awaiting review').length).toBeGreaterThan(0)
  })

  it('surfaces a safe review error without losing the trace', async () => {
    api.getMessageRun.mockResolvedValue(run())
    api.reviewMessageVariant.mockRejectedValue(
      new Error('Only variants from a completed or partial run can be reviewed.'),
    )
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('button', { name: 'Approve' }))

    expect(
      await screen.findByText('Only variants from a completed or partial run can be reviewed.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Variant 1' })).toBeInTheDocument()
  })

  it('hides review controls for a failed run', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'failed',
        variants: [],
        variant_count: 0,
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    renderRun()

    expect(await screen.findByText(/did not produce any variants/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })
})

describe('Retry', () => {
  it('offers retry for a failed run and navigates to the replacement', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'failed',
        variants: [],
        variant_count: 0,
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    api.retryMessageRun.mockResolvedValue({ id: 'r2' })
    renderRun()

    const retry = await screen.findByRole('button', { name: /Retry run/ })
    expect(screen.getByText(/new linked run/i)).toBeInTheDocument()
    fireEvent.click(retry)

    await waitFor(() => expect(api.retryMessageRun).toHaveBeenCalledWith('r1'))
    // Navigation to the replacement run refetches under the new id.
    await waitFor(() => expect(api.getMessageRun).toHaveBeenCalledWith('r2', expect.anything()))
  })

  it('does not offer retry for a succeeded run', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    expect(screen.queryByRole('button', { name: /Retry run/ })).not.toBeInTheDocument()
  })

  it('handles a retry-chain conflict safely', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'partial',
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    api.retryMessageRun.mockRejectedValue(
      new Error('This run has already been retried. Retry its replacement instead.'),
    )
    renderRun()

    fireEvent.click(await screen.findByRole('button', { name: /Retry run/ }))

    expect(await screen.findByText(/already been retried/)).toBeInTheDocument()
    // The original run is still fully displayed.
    expect(screen.getByRole('heading', { name: 'Variant 1' })).toBeInTheDocument()
  })

  it('offers retry for a stale running run', async () => {
    api.getMessageRun.mockResolvedValue(
      run({ status: 'running', is_stale: true, finished_at: null, variants: [], variant_count: 0 }),
    )
    renderRun()

    expect(await screen.findByRole('button', { name: /Retry run/ })).toBeInTheDocument()
    expect(screen.getByText('Interrupted')).toBeInTheDocument()
  })
})
