/**
 * Minimal API wrapper.
 *
 * Every call to the CivicPulse backend goes through `request()` so that the
 * base URL, JSON handling, and error shape are defined in exactly one place.
 * Components never call `fetch` directly.
 */

const DEFAULT_BASE_URL = 'http://localhost:8000'

/** Base URL of the API as seen from the browser (trailing slashes removed). */
export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || DEFAULT_BASE_URL
).replace(/\/+$/, '')

/** Error raised for transport failures and non-2xx responses. */
export class ApiError extends Error {
  constructor(message, { status = null, cause = undefined } = {}) {
    super(message, { cause })
    this.name = 'ApiError'
    this.status = status
  }
}

async function readJson(response) {
  try {
    return await response.json()
  } catch {
    // A body that is absent or not JSON is not itself an error; the status
    // code decides the outcome.
    return null
  }
}

async function request(path, { method = 'GET', body, headers, signal } = {}) {
  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      signal,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (cause) {
    // Let deliberate cancellations propagate untouched so callers can ignore them.
    if (cause?.name === 'AbortError') throw cause
    throw new ApiError('The CivicPulse API could not be reached.', { cause })
  }

  const payload = await readJson(response)

  if (!response.ok) {
    const detail =
      typeof payload?.detail === 'string' ? payload.detail : undefined
    throw new ApiError(
      detail ?? `The API responded with status ${response.status}.`,
      { status: response.status },
    )
  }

  return payload
}

export const api = {
  /** Liveness probe used by the connection indicator. */
  getHealth: (options) => request('/health', options),
}
