import { describe, expect, it } from 'vitest'
import { breakdownFixture } from '@/test/fixtures'
import { confidenceText, scaleText, severityBars, topContributorText } from './breakdown'

describe('saying why a theme ranks where it does', () => {
  it('names the customer group that adds the most, with its share and average severity', () => {
    expect(topContributorText(breakdownFixture())).toBe('Enterprise customers (each counts 3×) give 72% of this score: 2 pain points at an average severity of 3 out of 5.')
  })

  it('says so plainly when the biggest part has no customer segment, or there is nothing yet', () => {
    const none = breakdownFixture({ segments: [{ segment_id: null, name: 'No segment', weight: 1, insights: 1, points: 4, share: 1 }], raw: 4 })
    expect(topContributorText(none)).toBe('Pain points with no customer segment give 100% of this score: 1 pain point at an average severity of 4 out of 5.')
    expect(topContributorText(breakdownFixture({ segments: [], raw: 0 }))).toBe('There are no pain points in this theme yet.')
  })

  it('explains the scaling against the strongest theme, and the strongest itself', () => {
    expect(scaleText(breakdownFixture())).toBe("Its total is 25 against 40 for the strongest theme, so it scores 63 out of 100.")
    expect(scaleText(breakdownFixture({ business_impact: 100, strongest_raw: 25 }))).toBe('Its total is 25, the highest in the campaign, so it scores 100 and every other theme is shown against it.')
    expect(scaleText(breakdownFixture({ raw: 0, business_impact: 0, strongest_raw: null }))).toMatch(/scores 0/)
  })

  it('says what the roadmap card is sure of, and when agreement was not measured', () => {
    expect(confidenceText(breakdownFixture())).toBe('Confidence 4 out of 10: 2 sources, 4 mentions, and the pain points are 86% alike.')
    expect(confidenceText(breakdownFixture({ confidence: { sources: 1, mentions: 1, cohesion: null, sources_points: 0.8, mentions_points: 0.3, agreement_points: 0, score: 1 } }))).toBe('Confidence 1 out of 10: 1 source, 1 mention, and the pain points are not measured.')
  })

  it('lists all five severities, including those with none', () => {
    expect(severityBars(breakdownFixture())).toEqual([{ level: 1, count: 0 }, { level: 2, count: 1 }, { level: 3, count: 1 }, { level: 4, count: 2 }, { level: 5, count: 0 }])
  })
})
