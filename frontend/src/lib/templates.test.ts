import { describe, expect, it } from 'vitest'
import { campaignSchema, MAX_SEGMENTS } from './onboarding'
import { needsStage, presetFor, START_OPTIONS, STAGES } from './templates'

const orgs = START_OPTIONS.filter((o) => o.kind === 'org')
const option = (id: string) => START_OPTIONS.find((o) => o.id === id)!
const stage = (id: string) => STAGES.find((s) => s.id === id)!

describe('the campaign templates', () => {
  it('first asks the kind of product: four kinds, then Blank and the sample data', () => {
    expect(START_OPTIONS.map((o) => o.id)).toEqual(['b2b_saas', 'consumer', 'ecommerce', 'marketplace', 'blank', 'ledgerly'])
    expect(START_OPTIONS.map((o) => o.kind)).toEqual(['org', 'org', 'org', 'org', 'blank', 'sample'])
  })

  it('then asks the stage the product is at, from an idea to a live product', () => {
    expect(STAGES.map((s) => s.id)).toEqual(['idea', 'prelaunch', 'launch', 'upgrade', 'improve', 'churn', 'support'])
  })

  it('keeps each layer to seven choices or fewer', () => {
    expect(START_OPTIONS.length).toBeLessThanOrEqual(7)
    expect(STAGES.length).toBeLessThanOrEqual(7)
  })

  it('gives every title and id once', () => {
    for (const list of [START_OPTIONS, STAGES]) {
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length)
      expect(new Set(list.map((x) => x.title)).size).toBe(list.length)
    }
  })

  it('only the four kinds of product go on to choose a stage', () => {
    expect(START_OPTIONS.filter(needsStage).map((o) => o.id)).toEqual(['b2b_saas', 'consumer', 'ecommerce', 'marketplace'])
  })
})

describe('what a kind of product and a stage fill in', () => {
  const combos = orgs.flatMap((o) => STAGES.map((s) => [`${o.title} / ${s.title}`, o, s] as const))

  it.each(combos)('%s makes a campaign the form accepts, with a question and feedback to bring in', (_label, o, s) => {
    const preset = presetFor(o, s)
    expect(campaignSchema.safeParse({ name: preset.name, goal: preset.goal, segments: preset.segments }).success).toBe(true)
    expect(preset.goal.endsWith('?')).toBe(true)
    expect(preset.bring.length).toBeGreaterThan(0)
    expect(preset.sample).toBe(false)
  })

  it('writes the question for the people the product serves', () => {
    expect(presetFor(option('b2b_saas'), stage('churn')).goal).toBe('Why do customers leave or stop coming back?')
    expect(presetFor(option('consumer'), stage('upgrade')).goal).toBe('What do users like or dislike about the new version?')
    expect(presetFor(option('ecommerce'), stage('launch')).goal).toBe('What did shoppers say about the launch?')
    expect(presetFor(option('marketplace'), stage('support')).goal).toBe('What do sellers and buyers keep contacting us about?')
  })

  it('takes the customer groups from the product and the name, question and sources from the stage', () => {
    const preset = presetFor(option('consumer'), stage('idea'))
    expect(preset.segments).toEqual([{ name: 'Paying subscribers', tier: 'enterprise', weight: 3 }, { name: 'Trial users', tier: 'mid_market', weight: 2 }, { name: 'Free users', tier: 'free', weight: 1 }])
    expect(preset.name).toBe('Problem discovery')
    expect(preset.bring).toEqual(['Discovery interviews', 'Survey answers'])
  })

  it('weights the customers who matter most highest, with distinct group names', () => {
    for (const o of orgs) {
      const weights = o.segments.map((s) => s.weight)
      expect(weights).toEqual([...weights].sort((a, b) => b - a))
      expect(weights[0]).toBeGreaterThan(weights.at(-1)!)
      expect(new Set(o.segments.map((s) => s.name.toLowerCase())).size).toBe(o.segments.length)
      expect(o.segments.length).toBeLessThanOrEqual(MAX_SEGMENTS)
    }
  })

  it('leaves Blank empty, with the usual three groups and nothing to bring in', () => {
    const preset = presetFor(option('blank'))
    expect(preset).toMatchObject({ name: '', goal: '', sample: false, bring: [] })
    expect(preset.segments.map((s) => s.name)).toEqual(['Enterprise', 'Mid-Market', 'Free'])
  })

  it('makes the sample data the only template that comes with data', () => {
    expect(START_OPTIONS.filter((o) => o.kind === 'sample').map((o) => o.id)).toEqual(['ledgerly'])
    expect(presetFor(option('ledgerly'))).toMatchObject({ name: 'Ledgerly demo', sample: true, bring: [] })
    expect(presetFor(option('ledgerly')).segments.map((s) => s.name)).toEqual(['Enterprise', 'Mid-Market', 'Free']) // the demo's own groups
  })

  it('hands out copies of the segments, so editing the form never changes a template', () => {
    const preset = presetFor(option('b2b_saas'), stage('launch'))
    preset.segments[0].name = 'Changed'
    preset.segments[0].weight = 99
    expect(option('b2b_saas').segments[0].name).not.toBe('Changed')
    expect(option('b2b_saas').segments[0].weight).not.toBe(99)
  })
})
