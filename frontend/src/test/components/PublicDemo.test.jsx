import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AppShell from '../../components/AppShell'
import { API_BASE_URL } from '../../lib/api'
import { isReadOnly } from '../../lib/protection'

afterEach(() => vi.unstubAllGlobals())

function mockHealth({ publicDemo = false } = {}) {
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
          <Route path="/" element={<div>Page body</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('Synthetic demo notice', () => {
  it('is absent in ordinary local development', async () => {
    mockHealth({ publicDemo: false })
    renderShell()

    await screen.findByText('Page body')
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('appears when the backend reports public demo mode', async () => {
    mockHealth({ publicDemo: true })
    renderShell()

    const note = await screen.findByRole('note')
    expect(within(note).getByText(/Synthetic demo\./)).toBeInTheDocument()
  })

  it('says the AI results are deterministic demo output, not a hosted model', async () => {
    mockHealth({ publicDemo: true })
    renderShell()

    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent('deterministic demo output')
    expect(note).toHaveTextContent('no hosted model is called')
  })

  it('never names a model the demo does not run', async () => {
    mockHealth({ publicDemo: true })
    renderShell()

    const note = await screen.findByRole('note')
    expect(note.textContent).not.toMatch(/BERT|RoBERTa|GPT|OpenAI/i)
  })

  it('tells a visitor the showcase is read-only and how to try things', async () => {
    mockHealth({ publicDemo: true })
    renderShell()

    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent('showcase campaign is read-only')
    expect(note).toHaveTextContent('create your own')
  })

  it('does not hide the page body', async () => {
    mockHealth({ publicDemo: true })
    renderShell()

    await screen.findByRole('note')
    expect(screen.getByText('Page body')).toBeInTheDocument()
  })
})

describe('read-only classification', () => {
  it('treats only the showcase marker as read-only', () => {
    expect(isReadOnly({ protection: 'showcase' })).toBe(true)
    expect(isReadOnly({ protection: 'visitor' })).toBe(false)
    expect(isReadOnly({ protection: 'none' })).toBe(false)
  })

  it('never treats a missing field as read-only', () => {
    // Failing open here is correct: the backend is authoritative and will
    // refuse anything it must. Failing closed would disable every control if
    // the field were ever absent.
    expect(isReadOnly({})).toBe(false)
    expect(isReadOnly(null)).toBe(false)
    expect(isReadOnly(undefined)).toBe(false)
  })
})

describe('production API configuration', () => {
  it('resolves to the local backend in development', () => {
    // These tests run with import.meta.env.PROD false, which is the
    // development branch — and it must be the *only* branch with a fallback.
    expect(API_BASE_URL).toBe('http://localhost:8000')
  })

  it('fails a production build that was not given an API origin', async () => {
    // The real guard from vite.config.js. A bundle built without this value
    // can never acquire it later — Vite inlines VITE_* at build time — so it
    // would deploy green and then fail for every visitor.
    const { requireApiBaseUrlForProductionBuilds } = await import('../../../vite.config.js')
    const plugin = requireApiBaseUrlForProductionBuilds()

    expect(() =>
      plugin.configResolved({ mode: 'production', env: {} }),
    ).toThrow(/VITE_API_BASE_URL is required/)
    expect(() =>
      plugin.configResolved({ mode: 'production', env: { VITE_API_BASE_URL: '   ' } }),
    ).toThrow(/VITE_API_BASE_URL is required/)
  })

  it('allows a production build that was given one, and every development build', async () => {
    const { requireApiBaseUrlForProductionBuilds } = await import('../../../vite.config.js')
    const plugin = requireApiBaseUrlForProductionBuilds()

    expect(() =>
      plugin.configResolved({ mode: 'production', env: { VITE_API_BASE_URL: 'https://api.x' } }),
    ).not.toThrow()
    expect(() => plugin.configResolved({ mode: 'development', env: {} })).not.toThrow()
  })
})
