import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppShell from '../../components/AppShell'
import { NAV_ITEMS } from '../../lib/navigation'

/**
 * The shell's user-facing contract, pinned separately from the page bodies it
 * wraps. Phase 1 rebuilt the navigation rail, moved backend telemetry out of
 * the page header, and compacted the synthetic-demo notice; these are the
 * promises that rebuild must not have quietly broken.
 */

function mockHealth({ publicDemo }) {
  // `useBackendHealth` stores the whole `/health` payload as `service`, so
  // `public_demo_mode` sits at the top level of the response, not nested.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'ok',
        service: 'civicpulse-api',
        version: '0.1.0',
        public_demo_mode: publicDemo,
      }),
    })),
  )
}

function renderShell() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<h1>Page body</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => mockHealth({ publicDemo: true }))

afterEach(async () => {
  // Settle the in-flight health request before unstubbing, so a resolution
  // that lands after teardown cannot reject against a removed global.
  await act(async () => {})
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('navigation destinations', () => {
  it('offers every implemented route on desktop, and nothing that goes nowhere', async () => {
    renderShell()
    await screen.findByText('Page body')

    const nav = screen.getByRole('navigation', { name: 'Primary' })
    const links = within(nav).getAllByRole('link')

    expect(links.map((link) => link.textContent.trim())).toEqual([
      'Overview',
      'Campaigns',
      'Activity',
      'Messages',
      'Surveys',
    ])
    // Every item resolves to a real destination.
    for (const link of links) {
      expect(link.getAttribute('href')).toBeTruthy()
    }
  })

  it('offers the same destinations in the mobile drawer', async () => {
    renderShell()
    await screen.findByText('Page body')

    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))

    const drawer = screen.getByRole('dialog')
    const drawerLinks = within(drawer).getAllByRole('link')
    expect(drawerLinks.map((link) => link.textContent.trim())).toEqual(
      NAV_ITEMS.map((item) => item.label),
    )
  })

  it('has no Insights placeholder on either surface', async () => {
    renderShell()
    await screen.findByText('Page body')

    expect(screen.queryByText('Insights')).not.toBeInTheDocument()
    expect(screen.queryByText('Later')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))
    const drawer = screen.getByRole('dialog')
    expect(within(drawer).queryByText('Insights')).not.toBeInTheDocument()
    expect(within(drawer).queryByText('Later')).not.toBeInTheDocument()
  })
})

describe('synthetic-demo disclosure', () => {
  const ESSENTIAL = [
    [/data is\s+fictional/i, 'the data is fictional'],
    [/deterministic demo output/i, 'outputs are deterministic'],
    [/no\s+hosted model is called/i, 'no hosted model is called'],
    [/showcase campaign is read-only/i, 'the showcase is read-only'],
    [/create your own/i, 'a visitor can create their own'],
  ]

  it.each(ESSENTIAL)('states %s as visible text', async (pattern) => {
    renderShell()
    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent(pattern)
  })

  it('carries the facts in text, not in a hover-only tooltip', async () => {
    renderShell()
    const note = await screen.findByRole('note')

    // A `title` attribute is unreachable by touch and by most screen readers.
    expect(note).not.toHaveAttribute('title')
    expect(note.querySelector('[title]')).toBeNull()
  })

  it('never names a model the demo does not run', async () => {
    renderShell()
    const note = await screen.findByRole('note')
    expect(note.textContent).not.toMatch(/BERT|RoBERTa|GPT|OpenAI|Claude/i)
  })

  it('is absent outside public demo mode', async () => {
    mockHealth({ publicDemo: false })
    renderShell()

    await screen.findByText('Page body')
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})

describe('backend telemetry stays reachable', () => {
  it('is present on desktop as a live region, outside the page heading area', async () => {
    renderShell()
    await screen.findByText('Page body')

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(/backend/i)
    // It reports itself without the user asking, so it must announce politely.
    expect(status).toHaveAttribute('aria-live', 'polite')
  })

  it('is reachable inside the mobile drawer', async () => {
    renderShell()
    await screen.findByText('Page body')

    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))
    const drawer = screen.getByRole('dialog')

    expect(within(drawer).getByRole('status')).toHaveTextContent(/backend/i)
  })
})

describe('mobile drawer behaviour', () => {
  it('traps focus, closes on Escape, and restores focus to its trigger', async () => {
    renderShell()
    await screen.findByText('Page body')

    const trigger = screen.getByRole('button', { name: /open navigation menu/i })
    trigger.focus()
    fireEvent.click(trigger)

    const drawer = await screen.findByRole('dialog')
    // Initial focus lands inside the drawer body, not on the close button.
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true))

    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('closes after choosing a destination', async () => {
    renderShell()
    await screen.findByText('Page body')

    fireEvent.click(screen.getByRole('button', { name: /open navigation menu/i }))
    const drawer = await screen.findByRole('dialog')
    fireEvent.click(within(drawer).getByRole('link', { name: 'Campaigns' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('landmarks', () => {
  it('exposes one main, one contentinfo, and a named primary navigation', async () => {
    renderShell()
    await screen.findByText('Page body')

    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1)
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('lets the page own the only h1, so the shell never competes with it', async () => {
    renderShell()
    await screen.findByText('Page body')

    const headings = screen.getAllByRole('heading', { level: 1 })
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent('Page body')
  })
})
