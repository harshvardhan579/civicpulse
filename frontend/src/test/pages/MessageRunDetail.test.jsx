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

/** The record for one variant, located by its heading. */
function variantCard(index) {
  return screen.getByRole('heading', { name: `Variant ${index}` }).closest('article')
}

/**
 * Open a native `<details>` by its summary text.
 *
 * jsdom does not implement summary-click toggling, so the click is dispatched
 * (proving the summary is the control) and the resulting state is then applied
 * directly. Returns the element so a caller can assert it was closed first.
 */
function openDisclosure(scope, summaryText) {
  const summary = within(scope).getByText(summaryText)
  const details = summary.closest('details')
  fireEvent.click(summary)
  if (!details.open) details.open = true
  return details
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

    // Provider implementation detail moved into the provenance disclosure; it
    // is still rendered, just no longer competing with the drafts.
    const provenance = openDisclosure(document.body, 'Technical provenance')
    expect(within(provenance).getByText('3 of 3 maximum')).toBeInTheDocument()
    expect(within(provenance).getByText('325')).toBeInTheDocument()
    expect(within(provenance).getByText('2026.08-p1')).toBeInTheDocument()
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
    openDisclosure(variantCard(1), 'AI critique')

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
    openDisclosure(variantCard(1), 'Generation and revision trace')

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
    openDisclosure(variantCard(2), 'Generation and revision trace')

    const card = variantCard(2)
    expect(
      within(card).getByText('Values absent from the stored brief were detected'),
    ).toBeInTheDocument()
    expect(within(card).getByText('8,400')).toBeInTheDocument()
    // The original must remain readable after a revision — exactly once, in
    // the comparison.
    expect(within(card).getByText(REVISED_VARIANT.original_text)).toBeInTheDocument()
    // The revised text appears twice on purpose: once as the primary final
    // draft, and once as the right-hand side of the comparison.
    expect(within(card).getAllByText(REVISED_VARIANT.revised_text)).toHaveLength(2)
    expect(within(card).getByText(REVISED_VARIANT.revision_reason)).toBeInTheDocument()
    expect(within(card).getByText('Original AI draft')).toBeInTheDocument()
    expect(within(card).getByText('After the bounded revision')).toBeInTheDocument()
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
    expect(screen.getByText(/separate new run/i)).toBeInTheDocument()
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
    // `is_stale` is computed on read and only ever true for a `running` run.
    // There is no stored "interrupted" run status, so the chip says what the
    // data actually supports.
    expect(screen.getByText('Stopped reporting')).toBeInTheDocument()
    expect(screen.getByText('Running')).toBeInTheDocument()
  })
})

describe('Run identity and summary', () => {
  it('returns to the studio with the campaign still selected', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    const back = await screen.findByRole('link', { name: /Back to Message Studio/ })
    expect(back).toHaveAttribute('href', '/messages?campaign=c1')
  })

  it('states the channel, objective and synthetic provenance', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByText(/Community update · Explain the proposal/)).toBeInTheDocument()
    expect(screen.getByText('Synthetic demo')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('renders absolute timestamps carrying the original API values', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    const times = document.querySelectorAll('time')
    const values = [...times].map((node) => node.getAttribute('datetime'))
    expect(values).toContain('2026-01-01T00:00:00Z')
    expect(values).toContain('2026-01-01T00:00:05Z')
    for (const node of times) {
      expect(node.textContent).not.toMatch(/ago/i)
      expect(node.textContent).toMatch(/2026/)
    }
  })

  it('reports an unfinished run without inventing a finish time', async () => {
    api.getMessageRun.mockResolvedValue(
      run({ status: 'running', finished_at: null, variants: [], variant_count: 0 }),
    )
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByText('Not finished')).toBeInTheDocument()
  })

  it('summarises segments, drafts, review and revision from stored data', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByText('Audience segments')).toBeInTheDocument()
    expect(screen.getByText('Drafts')).toBeInTheDocument()
    // Both fixture variants are pending.
    expect(screen.getByText('2 awaiting')).toBeInTheDocument()
    // One of the two required a revision and received it, once.
    expect(screen.getByText('1 revised once')).toBeInTheDocument()
  })

  it('shows supplied guidance and never calls it evidence', async () => {
    api.getMessageRun.mockResolvedValue(run({ guidance: 'Keep it plain.\nLead with dates.' }))
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    const guidance = screen.getByText(/Keep it plain\./)
    expect(guidance).toHaveClass('whitespace-pre-line')
    expect(screen.getByText(/never treated as factual evidence/i)).toBeInTheDocument()
  })

  it('omits the guidance block entirely when none was supplied', async () => {
    api.getMessageRun.mockResolvedValue(run({ guidance: null }))
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText('Creative guidance supplied')).not.toBeInTheDocument()
  })
})

describe('Bounded workflow record', () => {
  it('records the five steps in order, as a semantic ordered list', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    const trace = (await screen.findByText('Bounded AI workflow')).closest('section')
    const steps = within(trace).getAllByRole('listitem')
    expect(steps).toHaveLength(5)
    expect(within(trace).getByRole('list').tagName).toBe('OL')
    expect(steps.map((step) => within(step).getByRole('heading').textContent)).toEqual([
      'Generation',
      'AI critique',
      'Deterministic claim check',
      'Bounded revision',
      'Human review',
    ])
  })

  it('shows no step as complete while a run is still running', async () => {
    // A `running` run always has zero variants: variants and the terminal
    // status are written in the same transaction.
    api.getMessageRun.mockResolvedValue(
      run({ status: 'running', finished_at: null, variants: [], variant_count: 0 }),
    )
    renderRun()

    const trace = (await screen.findByText('Bounded AI workflow')).closest('section')
    expect(within(trace).queryByText('Complete')).not.toBeInTheDocument()
    expect(within(trace).getAllByText('Not reached').length).toBeGreaterThan(0)
  })

  it('distinguishes a skipped revision from one that did not complete', async () => {
    api.getMessageRun.mockResolvedValue(run({ variants: [variant()], variant_count: 1 }))
    renderRun()

    const trace = (await screen.findByText('Bounded AI workflow')).closest('section')
    expect(within(trace).getByText('Skipped')).toBeInTheDocument()
    expect(within(trace).getByText(/No variant required revision/)).toBeInTheDocument()
  })

  it('reports a critique stage that did not complete on a partial run', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'partial',
        variants: [variant({ critique: null, workflow_status: 'generated' })],
        variant_count: 1,
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    renderRun()

    const trace = (await screen.findByText('Bounded AI workflow')).closest('section')
    expect(within(trace).getByText('Did not complete')).toBeInTheDocument()
    expect(screen.getByText(/completed only partially/i)).toBeInTheDocument()
    // Surviving variants remain readable.
    expect(screen.getByRole('heading', { name: 'Variant 1' })).toBeInTheDocument()
  })

  it('claims no factual or approval guarantee from a completed workflow', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    expect(
      screen.getByText(/does not establish that a draft is accurate, compliant, or approved/i),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/fact.checked|verified as accurate|guaranteed/i)
  })
})

describe('Drafts, evidence and final text', () => {
  it('shows the human edit as the final draft while preserving both AI stages', async () => {
    const edited = variant({
      revised_text: 'The revised AI candidate text for this synthetic variant.',
      human_edited_text: 'A human rewrote this candidate to be plainer and fully synthetic.',
      workflow_status: 'revised',
    })
    api.getMessageRun.mockResolvedValue(run({ variants: [edited], variant_count: 1 }))
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    const card = variantCard(1)
    expect(within(card).getByText(/This is your edited text/)).toBeInTheDocument()

    openDisclosure(card, 'Generation and revision trace')
    expect(within(card).getByText(edited.original_text)).toBeInTheDocument()
    expect(within(card).getAllByText(edited.revised_text).length).toBeGreaterThan(0)
    expect(within(card).getByText('Your edited text')).toBeInTheDocument()
  })

  it('keeps critique and trace closed by default so the draft leads', async () => {
    api.getMessageRun.mockResolvedValue(run({ variants: [variant()], variant_count: 1 }))
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    const card = variantCard(1)
    for (const details of card.querySelectorAll('details')) {
      expect(details.open).toBe(false)
    }
    // The draft itself is not behind any control, and is printed exactly
    // once: an unrevised original is the final draft, not a second text.
    expect(within(card).getAllByText(variant().original_text)).toHaveLength(1)
  })

  it('reports an absent critique honestly rather than as a passing one', async () => {
    api.getMessageRun.mockResolvedValue(
      run({ variants: [variant({ critique: null })], variant_count: 1 }),
    )
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    const card = variantCard(1)
    openDisclosure(card, 'AI critique')
    expect(within(card).getByText(/was not critiqued/i)).toBeInTheDocument()
    expect(within(card).queryByText('Strong')).not.toBeInTheDocument()
  })

  it('labels critique as model assessment and uses no numeric score', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    const card = variantCard(1)
    openDisclosure(card, 'AI critique')
    expect(within(card).getByText('Model assessment')).toBeInTheDocument()
    // Ordinal labels only — never converted into an invented number.
    expect(within(card).queryByText(/\d+\s*\/\s*(5|10|100)/)).not.toBeInTheDocument()
    expect(within(card).queryByText(/%/)).not.toBeInTheDocument()
  })

  it('handles a single segment with a single variant', async () => {
    api.getMessageRun.mockResolvedValue(run({ variants: [variant()], variant_count: 1 }))
    renderRun()

    expect(await screen.findByRole('heading', { name: /Daily Transit Riders/ })).toBeInTheDocument()
    expect(screen.getByText('1 draft')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(1)
  })

  it('preserves the API order of segments and variants', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        variants: [
          variant({ id: 'a1', variant_index: 1, segment_name_snapshot: 'Alpha Segment' }),
          variant({ id: 'a2', variant_index: 2, segment_name_snapshot: 'Alpha Segment' }),
          variant({ id: 'b1', variant_index: 1, segment_name_snapshot: 'Beta Segment' }),
        ],
        variant_count: 3,
      }),
    )
    renderRun()

    await screen.findByRole('heading', { name: /Alpha Segment/ })
    const headings = screen
      .getAllByRole('heading')
      .map((node) => node.textContent)
      .filter((text) => /Segment|Variant \d/.test(text))
    expect(headings.join(' | ')).toMatch(
      /Alpha Segment.*Variant 1.*Variant 2.*Beta Segment.*Variant 1/s,
    )
  })

  it('says plainly that a failed run has nothing to review', async () => {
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

    const drafts = (await screen.findByText('Drafts by audience segment')).closest('section')
    expect(within(drafts).getByText(/No variants were produced, so there is nothing to review/))
      .toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })
})

describe('Review, retry and protection guarantees', () => {
  it('refuses a second review request while one is in flight', async () => {
    api.getMessageRun.mockResolvedValue(run({ variants: [variant()], variant_count: 1 }))
    let resolveReview
    api.reviewMessageVariant.mockImplementation(
      () => new Promise((resolve) => (resolveReview = resolve)),
    )
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    const approve = within(variantCard(1)).getByRole('button', { name: 'Approve' })
    fireEvent.click(approve)

    await waitFor(() => expect(approve).toBeDisabled())
    expect(approve).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(approve)
    fireEvent.click(within(variantCard(1)).getByRole('button', { name: 'Reject' }))
    expect(api.reviewMessageVariant).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveReview({})
    })
  })

  it('keeps the draft and its evidence after a failed review', async () => {
    api.getMessageRun.mockResolvedValue(run({ variants: [variant()], variant_count: 1 }))
    api.reviewMessageVariant.mockRejectedValue(new Error('That review action could not be saved.'))
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    fireEvent.click(within(variantCard(1)).getByRole('button', { name: 'Approve' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved')
    expect(within(variantCard(1)).getAllByText(variant().original_text).length).toBeGreaterThan(0)
    // The action is available again for a deliberate second attempt.
    expect(within(variantCard(1)).getByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(document.body.textContent).not.toMatch(/sk-|Traceback|Authorization/i)
  })

  it('shows retry lineage and links to the parent run', async () => {
    api.getMessageRun.mockResolvedValue(run({ retry_of_run_id: 'r-parent' }))
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByText(/This run is a later attempt of/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'an earlier run' })).toHaveAttribute(
      'href',
      '/messages/runs/r-parent',
    )
    expect(screen.getByText(/kept exactly as it was recorded/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/overwrit|replaced the/i)
  })

  it('issues exactly one retry request and navigates using the returned id', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'failed',
        variants: [],
        variant_count: 0,
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    let resolveRetry
    api.retryMessageRun.mockImplementation(
      () => new Promise((resolve) => (resolveRetry = resolve)),
    )
    renderRun()

    const retry = await screen.findByRole('button', { name: /Retry run/ })
    fireEvent.click(retry)

    const pending = await screen.findByRole('button', { name: /Creating the new run/ })
    expect(pending).toBeDisabled()
    expect(pending).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(pending)
    expect(api.retryMessageRun).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveRetry({ id: 'r-child' })
    })
    await waitFor(() =>
      expect(api.getMessageRun).toHaveBeenCalledWith('r-child', expect.anything()),
    )
  })

  it('offers no review, retry or delete control for a protected showcase run', async () => {
    api.getCampaign.mockResolvedValue({ id: 'c1', title: 'Showcase', protection: 'showcase' })
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'partial',
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    expect(await screen.findByText(/Reviewing these variants is unavailable/)).toBeInTheDocument()
    for (const name of [/^Approve$/, /^Reject$/, /Edit/, /Retry run/, /delete/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    // Still fully readable.
    expect(screen.getAllByText(variant().original_text).length).toBeGreaterThan(0)
    expect(screen.getByText('Bounded AI workflow')).toBeInTheDocument()
  })

  it('never offers a delete control for a run or a variant', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { name: 'Variant 1' })
    expect(screen.queryByRole('button', { name: /delete|remove/i })).not.toBeInTheDocument()
  })
})

describe('Technical provenance', () => {
  it('collapses provenance and exposes no prompt, secret or provider internals', async () => {
    api.getMessageRun.mockResolvedValue(run())
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    const summary = screen.getByText('Technical provenance')
    const details = summary.closest('details')
    expect(details.open).toBe(false)

    details.open = true
    expect(within(details).getByText('Prompt version')).toBeInTheDocument()
    expect(within(details).getByText('Schema version')).toBeInTheDocument()
    expect(within(details).getByText(/Prompts, raw provider requests and responses/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(
      /sk-|Authorization|Traceback|chain.of.thought|system prompt/i,
    )
  })

  it('reports absent provider usage as unreported rather than zero', async () => {
    api.getMessageRun.mockResolvedValue(
      run({ provider_metadata: { schema_version: 'v1', provider: 'fake', model: 'deterministic-v1' } }),
    )
    renderRun()

    await screen.findByRole('heading', { level: 1 })
    const details = screen.getByText('Technical provenance').closest('details')
    details.open = true
    expect(within(details).getByText('Not reported by provider')).toBeInTheDocument()
    expect(within(details).getByText('Not recorded')).toBeInTheDocument()
  })
})

describe('Workflow state wording', () => {
  /** Every workflow row's rendered text, e.g. "Complete · 4 variants generated". */
  function workflowRows() {
    const trace = screen.getByText('Bounded AI workflow').closest('section')
    return within(trace)
      .getAllByRole('listitem')
      .map((row) => row.querySelector('p').textContent.trim())
  }

  it('never repeats the state word as its own detail', async () => {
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

    await screen.findByText('Bounded AI workflow')
    for (const row of workflowRows()) {
      expect(row).not.toMatch(/Not reached · Not reached/)
      expect(row).not.toMatch(/Did not complete · Stage did not complete/)
      // No row may restate its own state word after the separator.
      const [state, detail] = row.split(' · ')
      if (detail) expect(detail.toLowerCase()).not.toBe(state.toLowerCase())
    }
  })

  it('drops the redundant critique detail on a partial run but keeps the real one', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'partial',
        variants: [variant({ critique: null, workflow_status: 'generated' })],
        variant_count: 1,
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    renderRun()

    await screen.findByText('Bounded AI workflow')
    const rows = workflowRows()
    // Critique failed: the state word alone, with nothing restating it.
    expect(rows[1]).toBe('Did not complete')
    // Generation still carries its genuinely informative count.
    expect(rows[0]).toBe('Complete · 1 variant generated')
  })

  it('keeps a meaningful detail when the revision stage did not complete', async () => {
    api.getMessageRun.mockResolvedValue(
      run({
        status: 'partial',
        variants: [
          variant({ revision_requested: true, revised_text: null, workflow_status: 'critiqued' }),
          variant({ id: 'v8', variant_index: 2, revision_requested: true, revised_text: null }),
        ],
        variant_count: 2,
        error_code: 'provider_error',
        error_message: 'The AI provider could not complete this request.',
      }),
    )
    renderRun()

    await screen.findByText('Bounded AI workflow')
    const revision = workflowRows()[3]
    expect(revision).toMatch(/^Did not complete · /)
    // The count survives; the restating tail does not.
    expect(revision).toContain('2')
    expect(revision).not.toMatch(/stage did not complete/i)
  })

  it('states a running run has nothing recorded, without doubling the phrase', async () => {
    api.getMessageRun.mockResolvedValue(
      run({ status: 'running', is_stale: true, finished_at: null, variants: [], variant_count: 0 }),
    )
    renderRun()

    await screen.findByText('Bounded AI workflow')
    const rows = workflowRows()
    expect(rows[0]).toBe('Not reached')
    // The run-level chips and the "Finished" summary already say it is
    // unfinished; the workflow row must not repeat that as a second phrase.
    expect(rows[0]).not.toMatch(/Not finished/)
    expect(screen.getByText('Not finished')).toBeInTheDocument()
  })
})
