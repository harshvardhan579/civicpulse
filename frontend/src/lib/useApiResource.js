import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Fetch one API resource and track the loading/ready/error lifecycle every
 * page in this app needs. Re-fetches whenever `key` changes or `refresh` is
 * called; an in-flight request is aborted if a newer one supersedes it
 * before it resolves, so a slow stale response can never overwrite fresher
 * data.
 *
 * `fetcher` is read from a ref, synced after each render (not during it —
 * mutating a ref mid-render is unsafe), rather than listed as an effect
 * dependency: callers pass a fresh arrow function every render, and
 * depending on that directly would refetch on every render regardless of
 * `key`. `key` is the single value that should actually trigger a new
 * request; build it from whatever parameters the fetcher closes over (e.g.
 * `` `campaigns:${q}:${offset}` ``).
 *
 * The "loading" reset is applied during render (guarded by comparing
 * against the previous `[key, attempt]`) rather than inside the fetch
 * effect, so the effect body only ever does one thing — start the request —
 * instead of a synchronous setState plus an async one.
 *
 * @param {string} key
 * @param {(signal: AbortSignal) => Promise<any>} fetcher
 * @returns {{data: any, status: 'loading'|'ready'|'error', error: string|null, refresh: () => void}}
 */
export function useApiResource(key, fetcher) {
  const fetcherRef = useRef(fetcher)
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  const [state, setState] = useState({ data: null, status: 'loading', error: null })
  const [attempt, setAttempt] = useState(0)

  const [lastRequest, setLastRequest] = useState([key, attempt])
  if (lastRequest[0] !== key || lastRequest[1] !== attempt) {
    setLastRequest([key, attempt])
    setState((current) => ({ ...current, status: 'loading', error: null }))
  }

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    fetcherRef
      .current(controller.signal)
      .then((data) => {
        if (cancelled) return
        setState({ data, status: 'ready', error: null })
      })
      .catch((caught) => {
        if (cancelled || caught?.name === 'AbortError') return
        setState({
          data: null,
          status: 'error',
          error: caught?.message ?? 'Something went wrong.',
        })
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [key, attempt])

  const refresh = useCallback(() => setAttempt((current) => current + 1), [])

  return { ...state, refresh }
}
