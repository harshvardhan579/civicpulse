/**
 * Minimal API wrapper.
 *
 * Every call to the CivicPulse backend goes through `request()` so that the
 * base URL, JSON handling, and error shape are defined in exactly one place.
 * Components never call `fetch` directly.
 */

const DEVELOPMENT_BASE_URL = 'http://localhost:8000'

/**
 * Resolve the API base URL, failing loudly rather than silently wrong.
 *
 * `VITE_API_BASE_URL` is inlined by Vite at **build** time, so a production
 * bundle carries whatever value was present when it was built; setting the
 * variable on the running container changes nothing. A production build that
 * fell back to localhost would deploy successfully and then fail for every
 * visitor, with devtools showing requests to their own machine — so
 * production has no fallback at all.
 */
function resolveBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')

  if (import.meta.env.PROD) {
    throw new Error(
      'VITE_API_BASE_URL was not set when this bundle was built. ' +
        'A production build must be given the deployed API origin at build time.',
    )
  }
  return DEVELOPMENT_BASE_URL
}

/** Base URL of the API as seen from the browser (trailing slashes removed). */
export const API_BASE_URL = resolveBaseUrl()

/**
 * Error raised for transport failures and non-2xx responses.
 *
 * `fieldErrors` carries FastAPI's structured 422 validation detail (an array
 * of `{loc, msg, type}` entries) when the response provided one, so a form
 * can show a message next to the specific field that failed instead of only
 * a generic banner.
 */
export class ApiError extends Error {
  constructor(message, { status = null, fieldErrors = null, cause = undefined } = {}) {
    super(message, { cause })
    this.name = 'ApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

/** Build a `?a=1&b=2` query string, dropping undefined, null, and empty values. */
function toQueryString(params) {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

/** Turn a FastAPI 422 `detail` array into one readable sentence. */
function describeFieldErrors(detail) {
  return detail
    .map((entry) => {
      const field = Array.isArray(entry.loc) ? entry.loc.at(-1) : null
      const label = field && field !== 'body' ? `${field}: ` : ''
      return `${label}${entry.msg}`
    })
    .join(' ')
}

async function readJson(response) {
  if (response.status === 204) return null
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
    const detail = payload?.detail
    if (Array.isArray(detail)) {
      throw new ApiError(describeFieldErrors(detail) || 'The submitted data is invalid.', {
        status: response.status,
        fieldErrors: detail,
      })
    }
    throw new ApiError(
      typeof detail === 'string' ? detail : `The API responded with status ${response.status}.`,
      { status: response.status },
    )
  }

  return payload
}

function get(path, params, options = {}) {
  return request(`${path}${toQueryString(params)}`, { ...options, method: 'GET' })
}

export const api = {
  /** Liveness probe used by the connection indicator. */
  getHealth: (options) => request('/health', options),

  // --- Campaigns ---------------------------------------------------------
  listCampaigns: ({ q, status, limit, offset, signal } = {}) =>
    get('/api/v1/campaigns', { q, status, limit, offset }, { signal }),
  getCampaign: (campaignId, options) => get(`/api/v1/campaigns/${campaignId}`, null, options),
  createCampaign: (body) => request('/api/v1/campaigns', { method: 'POST', body }),
  updateCampaign: (campaignId, body) =>
    request(`/api/v1/campaigns/${campaignId}`, { method: 'PATCH', body }),
  deleteCampaign: (campaignId) =>
    request(`/api/v1/campaigns/${campaignId}`, { method: 'DELETE' }),

  // --- Audience segments ---------------------------------------------------
  listSegments: (campaignId, options) =>
    get(`/api/v1/campaigns/${campaignId}/segments`, null, options),
  createSegment: (campaignId, body) =>
    request(`/api/v1/campaigns/${campaignId}/segments`, { method: 'POST', body }),
  updateSegment: (campaignId, segmentId, body) =>
    request(`/api/v1/campaigns/${campaignId}/segments/${segmentId}`, {
      method: 'PATCH',
      body,
    }),
  deleteSegment: (campaignId, segmentId) =>
    request(`/api/v1/campaigns/${campaignId}/segments/${segmentId}`, { method: 'DELETE' }),

  // --- Activity ------------------------------------------------------------
  listActivity: ({ campaignId, eventType, limit, offset, signal } = {}) =>
    get(
      '/api/v1/activity',
      { campaign_id: campaignId, event_type: eventType, limit, offset },
      { signal },
    ),

  // --- Overview --------------------------------------------------------------
  getOverview: (options) => get('/api/v1/overview', null, options),

  // --- Message Studio --------------------------------------------------------
  getMessageStudioConfig: (options) => get('/api/v1/message-studio/config', null, options),
  listMessageRuns: (campaignId, { limit, offset, signal } = {}) =>
    get(`/api/v1/campaigns/${campaignId}/message-runs`, { limit, offset }, { signal }),
  createMessageRun: (campaignId, body) =>
    request(`/api/v1/campaigns/${campaignId}/message-runs`, { method: 'POST', body }),
  getMessageRun: (runId, options) => get(`/api/v1/message-runs/${runId}`, null, options),
  retryMessageRun: (runId) => request(`/api/v1/message-runs/${runId}/retry`, { method: 'POST' }),
  reviewMessageVariant: (runId, variantId, body) =>
    request(`/api/v1/message-runs/${runId}/variants/${variantId}`, { method: 'PATCH', body }),

  // --- Survey Intelligence ---------------------------------------------------
  getSurveyConfig: (options) => get('/api/v1/survey/config', null, options),
  listSurveyDatasets: (campaignId, { limit, offset, signal } = {}) =>
    get(`/api/v1/campaigns/${campaignId}/survey-datasets`, { limit, offset }, { signal }),
  /**
   * Import a CSV as multipart/form-data.
   *
   * `request()` is bypassed deliberately: it JSON-encodes bodies and sets a
   * JSON Content-Type, and a multipart upload needs the browser to set its own
   * boundary. Error handling is kept identical so callers see one ApiError
   * shape regardless of which path produced it.
   */
  importSurveyDataset: async (campaignId, { name, file }) => {
    const form = new FormData()
    form.append('name', name)
    form.append('file', file)

    let response
    try {
      response = await fetch(
        `${API_BASE_URL}/api/v1/campaigns/${campaignId}/survey-datasets`,
        { method: 'POST', body: form, headers: { Accept: 'application/json' } },
      )
    } catch (cause) {
      if (cause?.name === 'AbortError') throw cause
      throw new ApiError('The CivicPulse API could not be reached.', { cause })
    }

    const payload = await readJson(response)
    if (!response.ok) {
      const detail = payload?.detail
      if (Array.isArray(detail)) {
        throw new ApiError(describeFieldErrors(detail) || 'The submitted data is invalid.', {
          status: response.status,
          fieldErrors: detail,
        })
      }
      throw new ApiError(
        typeof detail === 'string' ? detail : `The API responded with status ${response.status}.`,
        { status: response.status },
      )
    }
    return payload
  },
  getSurveyDataset: (datasetId, options) =>
    get(`/api/v1/survey-datasets/${datasetId}`, null, options),
  deleteSurveyDataset: (datasetId) =>
    request(`/api/v1/survey-datasets/${datasetId}`, { method: 'DELETE' }),
  listSurveyResponses: (datasetId, { sentiment, signal } = {}) =>
    get(`/api/v1/survey-datasets/${datasetId}/responses`, { sentiment }, { signal }),
  analyzeSurveyDataset: (datasetId) =>
    request(`/api/v1/survey-datasets/${datasetId}/analyze`, { method: 'POST' }),
  correctSurveySentiment: (datasetId, responseId, sentiment) =>
    request(`/api/v1/survey-datasets/${datasetId}/responses/${responseId}/sentiment`, {
      method: 'PUT',
      body: { sentiment },
    }),
  clearSurveySentiment: (datasetId, responseId) =>
    request(`/api/v1/survey-datasets/${datasetId}/responses/${responseId}/sentiment`, {
      method: 'DELETE',
    }),
}
