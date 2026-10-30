import { describe, expect, it } from 'vitest'
import { edgeLook } from './edgeLook'

describe('how a connection is drawn', () => {
  it('is still and grey when nothing is flowing into the node it points at', () => {
    const look = edgeLook(false)
    expect(look.animated).toBe(false)
    expect(look.style.stroke).toBe('var(--muted)')
    expect(look.markerEnd.color).toBe('var(--muted)')
  })

  it('moves in the accent colour while the node it points at is running', () => {
    const look = edgeLook(true)
    expect(look.animated).toBe(true)
    expect(look.style.stroke).toBe('var(--accent)')
    expect(look.markerEnd.color).toBe('var(--accent)')
  })
})
