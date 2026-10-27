import { describe, expect, it } from 'vitest'
import { gettingStarted, SAMPLES, TOUR_STEPS } from './guide'
import type { Overview } from './onboarding'

type Patch = Partial<Omit<Overview, 'resources'>> & { resources?: Partial<Overview['resources']> }

const overview = ({ resources, ...rest }: Patch = {}): Overview =>
  ({
    insights: 0, themes: 0, roadmap_items: 0, segments: 3, sentiment: {},
    trend: { days: 7, resources: { current: 0, previous: 0 }, insights: { current: 0, previous: 0 }, themes: { current: 0, previous: 0 } },
    top_themes: [], recent_resources: [], last_run: null, telemetry: { calls: 0, tokens: 0, fallbacks: 0, by_model: [] },
    ...rest,
    resources: { total: 0, staged: 0, approved: 0, rejected: 0, waiting_for_analysis: 0, ...resources },
  }) as Overview

const done = (o: Overview) => gettingStarted(o).map((s) => s.done)

describe('gettingStarted', () => {
  it('starts with nothing done in an empty campaign', () => {
    expect(done(overview())).toEqual([false, false, false, false])
  })

  it('ticks each step from what is really in the campaign', () => {
    expect(done(overview({ resources: { total: 3, staged: 3 } }))).toEqual([true, false, false, false])
    expect(done(overview({ resources: { total: 3, approved: 3 } }))).toEqual([true, true, false, false])
    expect(done(overview({ resources: { total: 3, approved: 3 }, insights: 12, themes: 3 }))).toEqual([true, true, true, false])
    expect(done(overview({ resources: { total: 3, approved: 3 }, insights: 12, themes: 3, roadmap_items: 3 }))).toEqual([true, true, true, true])
  })

  it('does not call approval done while something is still waiting for it', () => {
    expect(done(overview({ resources: { total: 5, approved: 3, staged: 2 } }))[1]).toBe(false)
  })

  it('sends each step to the page where it is done', () => {
    expect(gettingStarted(overview()).map((s) => s.to)).toEqual(['/vault', '/vault', '/vault', '/roadmap'])
  })
})

describe('the tour', () => {
  it('starts and ends with a step that has no target, so it opens in the middle of the screen', () => {
    expect(TOUR_STEPS[0].target).toBeNull()
    expect(TOUR_STEPS.slice(1).every((s) => s.target)).toBe(true)
  })

  it('points at things that exist in the app shell', () => {
    expect(TOUR_STEPS.map((s) => s.target).filter(Boolean)).toEqual([['nav-vault', 'nav-menu'], ['nav-chat', 'nav-menu'], ['nav-roadmap', 'nav-menu'], ['nav-laboratory', 'nav-menu'], 'campaign', 'account'])
  })
})

describe('the sample pack', () => {
  it('lists five distinct files', () => {
    expect(new Set(SAMPLES.map((s) => s.file)).size).toBe(5)
    expect(SAMPLES.every((s) => s.file.startsWith('orbit-') && s.title && s.detail)).toBe(true)
  })
})
