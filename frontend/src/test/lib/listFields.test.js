import { describe, expect, it } from 'vitest'

import { fromRows, toRows } from '../../lib/listFields'

describe('toRows', () => {
  it('assigns a stable, unique id to each value', () => {
    const rows = toRows(['Fast buses', 'Lower fares'])
    expect(rows).toHaveLength(2)
    expect(rows[0].value).toBe('Fast buses')
    expect(rows[1].value).toBe('Lower fares')
    expect(rows[0].id).not.toBe(rows[1].id)
  })

  it('returns an empty array for undefined input', () => {
    expect(toRows(undefined)).toEqual([])
  })
})

describe('fromRows', () => {
  it('trims values and drops empty entries', () => {
    const result = fromRows([
      { id: '1', value: '  Fast buses  ' },
      { id: '2', value: '   ' },
      { id: '3', value: 'Lower fares' },
    ])
    expect(result).toEqual(['Fast buses', 'Lower fares'])
  })

  it('returns an empty array when every row is blank', () => {
    expect(fromRows([{ id: '1', value: '' }, { id: '2', value: '   ' }])).toEqual([])
  })
})
