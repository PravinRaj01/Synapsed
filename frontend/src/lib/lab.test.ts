import { describe, expect, it } from 'vitest'
import { formatDuration } from './lab'

describe('formatDuration', () => {
  it('shows milliseconds under a second, and seconds with one decimal after', () => {
    expect(formatDuration(340)).toBe('340 ms')
    expect(formatDuration(1234)).toBe('1.2 s')
  })
})
