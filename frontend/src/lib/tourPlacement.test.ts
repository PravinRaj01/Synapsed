import { describe, expect, it } from 'vitest'
import { placeCard } from './tourPlacement'

const card = { width: 352, height: 180 }
const desktop = { width: 1440, height: 900 }
const phone = { width: 412, height: 800 }

describe('placeCard', () => {
  it('goes in the middle when there is no target', () => {
    const p = placeCard(null, card, desktop)
    expect(p.side).toBe('middle')
    expect(p.left).toBe((1440 - 352) / 2)
    expect(p.top).toBeGreaterThanOrEqual(16)
  })

  it('sits to the right of a target in the side panel, level with it', () => {
    const p = placeCard({ top: 300, left: 12, width: 220, height: 40 }, card, desktop)
    expect(p.side).toBe('right')
    expect(p.left).toBe(12 + 220 + 6 + 12)
    expect(p.top).toBe(320 - 90) // centred on the target
  })

  it('keeps a side-panel card inside the screen when the target is near the top or bottom', () => {
    expect(placeCard({ top: 10, left: 12, width: 220, height: 40 }, card, desktop).top).toBe(16)
    expect(placeCard({ top: 880, left: 12, width: 220, height: 40 }, card, desktop).top).toBe(900 - 180 - 16)
  })

  it('prefers below a target in the top bar, and above when there is no room below', () => {
    const top = placeCard({ top: 10, left: 900, width: 150, height: 40 }, card, desktop)
    expect(top.side).toBe('below')
    expect(top.top).toBe(10 + 40 + 6 + 12)
    const bottom = placeCard({ top: 800, left: 600, width: 150, height: 40 }, card, desktop)
    expect(bottom.side).toBe('above')
    expect(bottom.top).toBe(800 - 6 - 12 - 180)
  })

  it('keeps the card off the screen edge for a target near the right edge', () => {
    const p = placeCard({ top: 10, left: 1380, width: 40, height: 40 }, card, desktop)
    expect(p.left + card.width + 16).toBeLessThanOrEqual(1440)
  })

  it('on a phone, puts a menu-button target below it, inside the screen', () => {
    const p = placeCard({ top: 12, left: 16, width: 40, height: 40 }, { width: 380, height: 220 }, phone)
    expect(p.side).toBe('below') // there is no room on the right of a phone-width screen
    expect(p.top).toBe(12 + 40 + 6 + 12)
    expect(p.left).toBe(16)
    expect(p.left + 380 + 16).toBeLessThanOrEqual(412)
  })

  it('falls back to the middle when nothing fits', () => {
    const p = placeCard({ top: 100, left: 100, width: 400, height: 700 }, { width: 380, height: 200 }, { width: 500, height: 800 })
    expect(p.side).toBe('middle')
  })
})
