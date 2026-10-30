import { describe, expect, it } from 'vitest'
import type { ChartResult, ChartSpec } from './charts'
import type { Doc } from './dashboard'
import { dashboardPayload, describePage, snapshotFrom } from './studioShare'

const spec = (patch: Partial<ChartSpec> = {}): ChartSpec => ({ type: 'bar', x: 'theme', y: 'insights', split_by: null, filters: [], limit: 12, title: null, since: null, until: null, resources: [], ...patch })
const result: ChartResult = { x: ['A', 'B'], series: [{ name: 'Insights', values: [3, 1] }], measure: 'Insights' }
const page = { filters: [], since: null, until: null }
const doc: Doc = {
  v: 1,
  page,
  tiles: [
    { id: 'c1', kind: 'chart', title: 'Themes', prompt: 'which themes', spec: spec(), layout: { x: 0, y: 0, w: 6, h: 6 } },
    { id: 'c2', kind: 'chart', spec: spec({ x: 'segment' }), layout: { x: 6, y: 0, w: 6, h: 6 } },
    { id: 'm', kind: 'matrix', layout: { x: 0, y: 6, w: 12, h: 8 } },
    { id: 'f', kind: 'forecast', forecast: { narrative: false } as never, layout: { x: 0, y: 14, w: 12, h: 6 } },
  ],
}

describe('what a dashboard link is made from', () => {
  it('sends the dashboard and each chart tile\'s spec as shown, null when nothing matches', () => {
    const narrowed = spec({ filters: [{ field: 'segment', values: ['enterprise'] }] })
    const payload = dashboardPayload(doc, { c1: narrowed, c2: null })
    expect(payload.doc).toBe(doc)
    expect(payload.specs).toEqual({ c1: narrowed, c2: null }) // the matrix and forecast have no spec
  })

  it('treats a chart with no entry as having no matching data', () => {
    expect(dashboardPayload(doc, {}).specs).toEqual({ c1: null, c2: null })
  })
})

describe('the snapshot used for the PDF', () => {
  const matrix = { impact_line: 50, frequency_line: 3, points: [], quadrants: [] }

  it('holds the charts with their numbers, the matrix, and counts the forecast as left out', () => {
    const snap = snapshotFrom({ campaign: 'Q3', doc, effective: { c1: spec(), c2: null }, results: { c1: { data: result } }, matrix })
    expect(snap.campaign).toBe('Q3')
    expect(snap.left_out).toBe(1)
    expect(snap.tiles.map((t) => [t.id, t.kind])).toEqual([['c1', 'chart'], ['c2', 'chart'], ['m', 'matrix']])
    expect(snap.tiles[0]).toMatchObject({ title: 'Themes', prompt: 'which themes', result })
    expect(snap.tiles[1]).toMatchObject({ spec: null, result: null }) // no data matched its filters
    expect(snap.tiles[2]).toMatchObject({ matrix })
  })

  it('has no result for a chart whose numbers have not arrived', () => {
    const snap = snapshotFrom({ campaign: 'Q3', doc, effective: { c1: spec(), c2: spec() }, results: {}, matrix: undefined })
    expect(snap.tiles[0].result).toBeNull()
  })
})

describe('describing the page filters', () => {
  it('says nothing when there are none', () => {
    expect(describePage(page)).toBeNull()
  })

  it('lists the filters and the dates in words', () => {
    expect(describePage({ filters: [{ field: 'segment', values: ['Enterprise', 'Free'] }], since: '2026-10-01', until: '2026-10-20' })).toBe('segment Enterprise or Free, from 2026-10-01, to 2026-10-20')
  })
})
