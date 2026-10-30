import { describe, expect, it } from 'vitest'
import { newSinceWritten, type Persona } from './personas'
import { MAX_HELPED, whoThisHelps } from './whoThisHelps'

const persona = (over: Partial<Persona> = {}): Persona => ({
  id: 'p1', campaign_id: 'c1', segment_id: 's1', segment: 'Enterprise', tier: 'enterprise', name: 'The Finance Admin', description: 'Closes the books.',
  attributes: { generated: true, goals: [], frustrations: [], behaviours: [], typical_use_cases: [], quotes: [], insight_count: 2, evidence_used: 2 },
  current_insight_count: 2, ...over,
})
const seg = (segment_id: string | null, insights: number, share: number) => ({ segment_id, insights, share })

describe('who this helps', () => {
  it('is empty without personas', () => {
    expect(whoThisHelps([], [seg('s1', 3, 0.7)])).toEqual([])
  })

  it('matches personas to the segments that raised the theme, biggest share first', () => {
    const rows = whoThisHelps(
      [persona({ id: 'a', name: 'Free one', segment_id: 's2', segment: 'Free' }), persona({ id: 'b', name: 'Enterprise one' })],
      [seg('s1', 3, 0.7), seg('s2', 1, 0.3)],
    )
    expect(rows.map((r) => [r.name, r.insights, r.percent])).toEqual([['Enterprise one', 3, 70], ['Free one', 1, 30]])
  })

  it('leaves out personas without a segment and segments that did not raise the theme', () => {
    const rows = whoThisHelps([persona({ id: 'a', segment_id: null, segment: null }), persona({ id: 'b', segment_id: 's9' })], [seg('s1', 3, 1), seg('s9', 0, 0)])
    expect(rows).toEqual([])
  })

  it('shows at most four', () => {
    const personas = Array.from({ length: 6 }, (_, i) => persona({ id: `p${i}`, name: `P${i}`, segment_id: `s${i}`, segment: `S${i}` }))
    const segments = personas.map((p, i) => seg(p.segment_id, 1, 0.1 + i / 100))
    expect(whoThisHelps(personas, segments)).toHaveLength(MAX_HELPED)
  })
})

describe('a persona that is out of date', () => {
  it('counts the pain points added since it was written', () => {
    expect(newSinceWritten(persona({ current_insight_count: 5 }))).toBe(3)
  })

  it('is never out of date when up to date, written by hand or without a segment', () => {
    expect(newSinceWritten(persona())).toBe(0)
    expect(newSinceWritten(persona({ current_insight_count: 9, attributes: { ...persona().attributes, generated: false } }))).toBe(0)
    expect(newSinceWritten(persona({ current_insight_count: 9, segment_id: null }))).toBe(0)
    expect(newSinceWritten(persona({ current_insight_count: 1 }))).toBe(0) // fewer now (sources removed): nothing to refresh for
  })
})
