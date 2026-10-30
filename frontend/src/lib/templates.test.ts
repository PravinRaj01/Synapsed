import { describe, expect, it } from 'vitest'
import { campaignSchema, MAX_SEGMENTS } from './onboarding'
import { CAMPAIGN_TEMPLATES, templateSegments } from './templates'

describe('the campaign templates', () => {
  it('offers a blank start, the four kinds of product and the sample data', () => {
    expect(CAMPAIGN_TEMPLATES.map((t) => t.id)).toEqual(['blank', 'b2b_saas', 'consumer', 'ecommerce', 'marketplace', 'ledgerly'])
  })

  it.each(CAMPAIGN_TEMPLATES.map((t) => [t.title, t] as const))('%s fills in a campaign the form accepts, apart from the name a blank one leaves open', (_title, t) => {
    const result = campaignSchema.safeParse({ name: t.name || 'My campaign', goal: t.goal, segments: t.segments })
    expect(result.success).toBe(true)
  })

  it('gives each template customer groups with distinct names and weights the form allows', () => {
    for (const t of CAMPAIGN_TEMPLATES) {
      expect(new Set(t.segments.map((s) => s.name.toLowerCase())).size).toBe(t.segments.length)
      expect(t.segments.length).toBeLessThanOrEqual(MAX_SEGMENTS)
      for (const s of t.segments) expect(s.weight).toBeGreaterThanOrEqual(0.1)
    }
  })

  it('weights the customers who matter most highest in each product type', () => {
    for (const t of CAMPAIGN_TEMPLATES.filter((x) => x.id !== 'blank' && !x.sample)) {
      const weights = t.segments.map((s) => s.weight)
      expect(weights).toEqual([...weights].sort((a, b) => b - a)) // listed from most to least weight
      expect(weights[0]).toBeGreaterThan(weights.at(-1)!)
    }
  })

  it('has exactly one template that comes with sample data, and its groups match the demo\'s own', () => {
    const samples = CAMPAIGN_TEMPLATES.filter((t) => t.sample)
    expect(samples.map((t) => t.id)).toEqual(['ledgerly'])
    expect(samples[0].segments.map((s) => s.name)).toEqual(['Enterprise', 'Mid-Market', 'Free'])
  })

  it('gives ids and titles that are all different', () => {
    expect(new Set(CAMPAIGN_TEMPLATES.map((t) => t.id)).size).toBe(CAMPAIGN_TEMPLATES.length)
    expect(new Set(CAMPAIGN_TEMPLATES.map((t) => t.title)).size).toBe(CAMPAIGN_TEMPLATES.length)
  })

  it('hands out copies of the segments, so editing the form never changes a template', () => {
    const t = CAMPAIGN_TEMPLATES[1]
    const copy = templateSegments(t)
    copy[0].name = 'Changed'
    copy[0].weight = 99
    expect(t.segments[0].name).not.toBe('Changed')
    expect(t.segments[0].weight).not.toBe(99)
  })
})
