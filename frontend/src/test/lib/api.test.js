import { afterEach, describe, expect, it, vi } from 'vitest'

import { API_BASE_URL, api, ApiError } from '../../lib/api'

function mockFetchResolving(response) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api requests', () => {
  it('builds a query string, dropping undefined and empty values', async () => {
    const fetchMock = mockFetchResolving({
      ok: true,
      status: 200,
      json: async () => ({ items: [], total: 0, limit: 20, offset: 0 }),
    })

    await api.listCampaigns({ q: '', status: undefined, limit: 20, offset: 0 })

    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/api/v1/campaigns?limit=20&offset=0`,
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('sends a JSON body and Content-Type on a write request', async () => {
    const fetchMock = mockFetchResolving({
      ok: true,
      status: 201,
      json: async () => ({ id: 'c1' }),
    })

    await api.createCampaign({ title: 'Test' })

    expect(fetchMock).toHaveBeenCalledWith(
      `${API_BASE_URL}/api/v1/campaigns`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ title: 'Test' }),
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    )
  })

  it('treats a 204 response as no content', async () => {
    mockFetchResolving({
      ok: true,
      status: 204,
      json: async () => {
        throw new Error('a 204 response has no body to parse')
      },
    })
    await expect(api.deleteCampaign('c1')).resolves.toBeNull()
  })

  it('throws an ApiError carrying the string detail from a non-2xx response', async () => {
    mockFetchResolving({
      ok: false,
      status: 404,
      json: async () => ({ detail: 'Campaign not found.' }),
    })

    await expect(api.getCampaign('missing')).rejects.toMatchObject({
      name: 'ApiError',
      message: 'Campaign not found.',
      status: 404,
    })
  })

  it('combines a structured 422 detail array into one message and keeps fieldErrors', async () => {
    const detail = [
      { loc: ['body', 'title'], msg: 'Field required', type: 'missing' },
      {
        loc: ['body', 'objective'],
        msg: 'String should have at least 10 characters',
        type: 'too_short',
      },
    ]
    mockFetchResolving({ ok: false, status: 422, json: async () => ({ detail }) })

    let caught = null
    try {
      await api.createCampaign({})
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(ApiError)
    expect(caught.message).toContain('title: Field required')
    expect(caught.message).toContain('objective: String should have at least 10 characters')
    expect(caught.fieldErrors).toEqual(detail)
  })

  it('wraps a network failure in a generic, reachable ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(api.getHealth()).rejects.toMatchObject({
      name: 'ApiError',
      message: 'The CivicPulse API could not be reached.',
    })
  })

  it('lets an AbortError pass through unwrapped', async () => {
    const abortError = new DOMException('Aborted', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError))

    await expect(api.getHealth()).rejects.toBe(abortError)
  })
})
