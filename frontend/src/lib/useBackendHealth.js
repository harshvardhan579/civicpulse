import { useCallback, useEffect, useState } from 'react'

import { api } from './api'

/** How often the indicator re-checks the backend, in milliseconds. */
const POLL_INTERVAL_MS = 30_000

const UNREACHABLE_MESSAGE = 'The CivicPulse API could not be reached.'

const INITIAL_HEALTH = { status: 'checking', service: null, error: null }

/**
 * Track backend availability via `GET /health`.
 *
 * The probe runs on mount, then on an interval. `refresh` bumps an attempt
 * counter, which restarts the effect with a fresh request — the in-flight
 * request is aborted by the effect cleanup.
 *
 * @returns {{status: 'checking'|'connected'|'unavailable', service: object|null,
 *   error: string|null, refresh: () => void}}
 */
export function useBackendHealth() {
  const [health, setHealth] = useState(INITIAL_HEALTH)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    async function probe() {
      try {
        const payload = await api.getHealth({ signal: controller.signal })
        if (cancelled) return
        setHealth({ status: 'connected', service: payload, error: null })
      } catch (caught) {
        // A cancelled request is not a failure — the component moved on.
        if (cancelled || caught?.name === 'AbortError') return
        setHealth({
          status: 'unavailable',
          service: null,
          error: caught?.message ?? UNREACHABLE_MESSAGE,
        })
      }
    }

    probe()
    // A poll that finds the backend still healthy leaves the indicator steady
    // rather than flickering back through "checking".
    const timer = setInterval(probe, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      clearInterval(timer)
      controller.abort()
    }
  }, [attempt])

  const refresh = useCallback(() => {
    setHealth((current) => ({ ...current, status: 'checking' }))
    setAttempt((current) => current + 1)
  }, [])

  return { ...health, refresh }
}
