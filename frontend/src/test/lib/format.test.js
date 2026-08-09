import { afterEach, describe, expect, it, vi } from 'vitest'

import { formatDateTime, formatRelativeTime } from '../../lib/format'

describe('formatDateTime', () => {
  it('formats a valid ISO timestamp as a non-empty string', () => {
    const result = formatDateTime('2026-01-15T10:30:00Z')
    expect(typeof result).toBe('string')
    expect(result).not.toBe('')
  })

  it('returns an empty string for missing or invalid input', () => {
    expect(formatDateTime(null)).toBe('')
    expect(formatDateTime(undefined)).toBe('')
    expect(formatDateTime('not-a-date')).toBe('')
  })
})

describe('formatRelativeTime', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('describes a moment in the recent past in minutes', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-15T12:00:00Z'))
    expect(formatRelativeTime('2026-01-15T11:55:00Z')).toMatch(/5 minutes ago/)
  })

  it('describes a moment in the future', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-15T12:00:00Z'))
    expect(formatRelativeTime('2026-01-15T14:00:00Z')).toMatch(/in 2 hours/)
  })

  it('falls back to days for a moment beyond the hour range', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-15T12:00:00Z'))
    expect(formatRelativeTime('2026-01-13T12:00:00Z')).toMatch(/2 days ago/)
  })

  it('returns an empty string for missing or invalid input', () => {
    expect(formatRelativeTime(null)).toBe('')
    expect(formatRelativeTime('not-a-date')).toBe('')
  })
})
