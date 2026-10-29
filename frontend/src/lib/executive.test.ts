import { describe, expect, it } from 'vitest'
import { healthTone, placeBlocks } from './executive'

describe('placing report blocks on PDF pages', () => {
  it('stacks blocks on the first page with a gap, below the margin', () => {
    expect(placeBlocks([50, 40], 297, 10, 4)).toEqual([
      { page: 0, y: 10, scale: 1 },
      { page: 0, y: 64, scale: 1 },
    ])
  })

  it('starts a new page rather than cutting a block that does not fit', () => {
    const placed = placeBlocks([150, 130, 30], 297, 10, 4) // 277 mm of room per page
    expect(placed.map((p) => p.page)).toEqual([0, 1, 1])
    expect(placed[1].y).toBe(10) // the second page starts at the margin
    expect(placed[2].y).toBe(10 + 130 + 4)
  })

  it('shrinks a block taller than a whole page so it fits one', () => {
    const [only] = placeBlocks([554], 297, 10, 4)
    expect(only.scale).toBeCloseTo(0.5)
    expect(only.page).toBe(0)
  })

  it('puts a big block first on its own page after smaller ones', () => {
    const placed = placeBlocks([20, 277], 297, 10, 4)
    expect(placed.map((p) => p.page)).toEqual([0, 1])
  })
})

describe('the health colour', () => {
  it('turns amber at 50 and green at 75, and is neutral with no score', () => {
    expect([100, 75, 74, 50, 49, 0].map(healthTone)).toEqual(['positive', 'positive', 'warning', 'warning', 'negative', 'negative'])
    expect(healthTone(null)).toBe('neutral')
  })
})
