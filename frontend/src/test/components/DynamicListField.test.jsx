import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import DynamicListField from '../../components/DynamicListField'

describe('DynamicListField', () => {
  it('renders one input per row with its current value', () => {
    render(
      <DynamicListField
        label="Priorities"
        rows={[
          { id: 'a', value: 'Fast buses' },
          { id: 'b', value: 'Lower fares' },
        ]}
        onChange={vi.fn()}
        maxItems={8}
      />,
    )
    expect(screen.getByDisplayValue('Fast buses')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Lower fares')).toBeInTheDocument()
  })

  it('appends a new empty row without altering existing rows', () => {
    const onChange = vi.fn()
    render(
      <DynamicListField
        label="Priorities"
        rows={[{ id: 'a', value: 'Fast buses' }]}
        onChange={onChange}
        maxItems={8}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /add priorities/i }))

    expect(onChange).toHaveBeenCalledTimes(1)
    const nextRows = onChange.mock.calls[0][0]
    expect(nextRows).toHaveLength(2)
    expect(nextRows[0]).toEqual({ id: 'a', value: 'Fast buses' })
    expect(nextRows[1].value).toBe('')
  })

  it('removes exactly the targeted row by id, not by position', () => {
    const onChange = vi.fn()
    render(
      <DynamicListField
        label="Concerns"
        rows={[
          { id: 'a', value: 'First' },
          { id: 'b', value: 'Second' },
          { id: 'c', value: 'Third' },
        ]}
        onChange={onChange}
        maxItems={8}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /remove concerns entry 2/i }))
    expect(onChange).toHaveBeenCalledWith([
      { id: 'a', value: 'First' },
      { id: 'c', value: 'Third' },
    ])
  })

  it('edits the value of the row that was changed', () => {
    const onChange = vi.fn()
    render(
      <DynamicListField
        label="Concerns"
        rows={[
          { id: 'a', value: 'First' },
          { id: 'b', value: 'Second' },
        ]}
        onChange={onChange}
        maxItems={8}
      />,
    )
    fireEvent.change(screen.getByDisplayValue('Second'), { target: { value: 'Updated' } })
    expect(onChange).toHaveBeenCalledWith([
      { id: 'a', value: 'First' },
      { id: 'b', value: 'Updated' },
    ])
  })

  it('disables the add button once maxItems is reached', () => {
    render(
      <DynamicListField
        label="Guardrails"
        rows={[{ id: 'a', value: 'One' }]}
        onChange={vi.fn()}
        maxItems={1}
      />,
    )
    expect(screen.getByRole('button', { name: /add guardrails/i })).toBeDisabled()
    expect(screen.getByText('(1/1)')).toBeInTheDocument()
  })
})
