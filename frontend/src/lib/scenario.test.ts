import { describe, expect, it } from 'vitest'
import { forecastRows, forecastTable, impactChangeText, rankChangeText, scenarioBody, scenarioRows, trendText, type Forecast, type Scenario } from './scenario'

const base: Forecast = {
  metric: 'insights', scope: {}, estimate: true, trend: 'rising', weekly_change: 1.46, method: 'Holt', weeks_used: 4, interval: '80%', note: 'An estimate.', narrative: null,
  series: [
    { week: '2026-10-05', value: 3, partial: false }, { week: '2026-10-12', value: 5, partial: false },
    { week: '2026-10-19', value: 6, partial: false }, { week: '2026-10-26', value: 2, partial: true },
  ],
  forecast: [{ week: '2026-10-26', value: 7, lower: 5, upper: 9 }, { week: '2026-11-02', value: 8, lower: 5.5, upper: 10.5 }],
}

describe('forecastRows', () => {
  it('joins the forecast to the last complete week and puts forecast values on the partial week', () => {
    const rows = forecastRows(base)
    expect(rows.map((r) => r.week)).toEqual(['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02'])
    expect(rows[2]).toMatchObject({ actual: 6, forecast: 6 }) // the line starts where the history stops
    expect(rows[3]).toMatchObject({ actual: 2, partial: true, forecast: 7, range: [5, 9] })
    expect(rows[4]).toMatchObject({ forecast: 8, range: [5.5, 10.5] })
    expect(rows[4].actual).toBeUndefined()
  })

  it('is just the history when there is no forecast', () => {
    const rows = forecastRows({ ...base, forecast: null, trend: null })
    expect(rows).toHaveLength(4)
    expect(rows.every((r) => r.forecast === undefined && r.range === undefined)).toBe(true)
  })
})

describe('trendText', () => {
  it('says which way and how fast, in the metric\'s own words', () => {
    expect(trendText(base)).toBe('Rising by about 1.5 pain points a week')
    expect(trendText({ ...base, metric: 'impact', trend: 'falling', weekly_change: -2 })).toBe('Falling by about 2 impact points a week')
    expect(trendText({ ...base, trend: 'flat', weekly_change: 0 })).toBe('Flat: about the same number of pain points each week')
  })

  it('is null when there is no trend', () => {
    expect(trendText({ ...base, trend: null, weekly_change: null })).toBeNull()
  })
})

describe('forecastTable', () => {
  it('writes every week with what happened, the forecast and its range', () => {
    const t = forecastTable(forecastRows(base))
    expect(t.head).toEqual(['Week of', 'Actual', 'Forecast', '80% range'])
    expect(t.body).toHaveLength(5)
    expect(t.body[3][0]).toContain('(so far)')
    expect(t.body[3].slice(1)).toEqual(['2', '7', '5 to 9'])
    expect(t.body[0].slice(1)).toEqual(['3', '', ''])
  })
})

describe('scenarioBody', () => {
  const segments = [{ id: 's1', weight: 3 }, { id: 's2', weight: 1 }]

  it('sends only the weights that were moved', () => {
    expect(scenarioBody(segments, { s1: '3', s2: '2.5' }, [])).toEqual({ segment_weights: { s2: 2.5 }, extra_insights: [], narrative: true })
  })

  it('sends complete added-insight rows, with the severity only when given', () => {
    const body = scenarioBody(segments, {}, [
      { id: 'a', themeId: 't1', segmentId: 's1', count: '5', severity: '4' },
      { id: 'b', themeId: 't2', segmentId: '', count: '2', severity: '' },
      { id: 'c', themeId: '', segmentId: '', count: '2', severity: '' }, // no theme
      { id: 'd', themeId: 't1', segmentId: '', count: '0', severity: '' }, // no count
    ])
    expect(body?.extra_insights).toEqual([
      { theme_id: 't1', segment_id: 's1', count: 5, severity: 4 },
      { theme_id: 't2', segment_id: null, count: 2, severity: null },
    ])
  })

  it('is null when nothing changed, and ignores weights out of range or not numbers', () => {
    expect(scenarioBody(segments, { s1: '3', s2: '1' }, [])).toBeNull()
    expect(scenarioBody(segments, { s1: '0', s2: 'abc' }, [])).toBeNull()
    expect(scenarioBody(segments, { s1: '25' }, [])).toBeNull()
  })
})

describe('what-if wording', () => {
  it('describes rank and impact changes in words as well as signs', () => {
    expect(rankChangeText(2)).toBe('up 2 places')
    expect(rankChangeText(-1)).toBe('down 1 place')
    expect(rankChangeText(0)).toBe('no change')
    expect(impactChangeText(12.34)).toBe('+12.3')
    expect(impactChangeText(-5)).toBe('−5')
    expect(impactChangeText(0.01)).toBe('no change')
  })

  it('orders the before-and-after bars by the new impact', () => {
    const at = (impact: number, rank: number) => ({ business_impact: impact, rank, frequency: 1 })
    const s = {
      estimate: true, assumptions: { segment_weights: [], extra_insights: [] }, top_before: 'A', top_after: 'B', narrative: null, note: '',
      themes: [
        { theme_id: '1', label: 'A', before: at(100, 1), after: at(60, 2), impact_change: -40, rank_change: -1 },
        { theme_id: '2', label: 'B', before: at(80, 2), after: at(100, 1), impact_change: 20, rank_change: 1 },
      ],
    } as Scenario
    expect(scenarioRows(s).map((r) => r.label)).toEqual(['B', 'A'])
  })
})
