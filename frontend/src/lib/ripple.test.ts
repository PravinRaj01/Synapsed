import { describe, expect, it } from 'vitest'
import { reach, rippleFrames } from './ripple'

const points = (frame: string) => [...frame.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))
const radii = (frame: string, o: { x: number; y: number }) => points(frame).map((p) => Math.hypot(p.x - o.x, p.y - o.y))

describe('the wavy reveal', () => {
  const origin = { x: 100, y: 700 }
  const frames = rippleFrames(origin, 1440, 900)

  it('reaches the corner furthest from the button', () => {
    expect(reach(origin, 1440, 900)).toBeCloseTo(Math.hypot(1340, 700), 5)
  })

  it('starts as a point on the button', () => {
    expect(Math.max(...radii(frames[0], origin))).toBe(0)
  })

  it('ends as a smooth circle that covers the whole screen', () => {
    const last = radii(frames[frames.length - 1], origin)
    expect(Math.min(...last)).toBeGreaterThanOrEqual(reach(origin, 1440, 900))
    expect(Math.max(...last) - Math.min(...last)).toBeLessThan(1) // the waves have died away
  })

  it('has a wavy edge part way through', () => {
    const middle = radii(frames[Math.floor(frames.length / 2)], origin)
    expect(Math.max(...middle) - Math.min(...middle)).toBeGreaterThan(20)
  })

  it('keeps the same number of corners in every frame so the browser can blend them', () => {
    expect(new Set(frames.map((f) => points(f).length)).size).toBe(1)
  })
})
