import { describe, expect, it } from 'vitest'
import type { ChartSpec } from './charts'
import {
  addChartTile, addForecastTile, clampLayout, packTiles, unfoldLayout, viewLayout, zoomColumns, clickToFilter, COLUMNS, defaultDashboard, describeCross, effectiveSpec, EMPTY_DOC, inReadingOrder, moveInOrder, nudgeTile, removeTile, setTile,
  specKey, themeCross, toDoc, valueLabel, withLayout, type Cross, type Doc, type Page, type Tile,
} from './dashboard'

const spec = (patch: Partial<ChartSpec> = {}): ChartSpec => ({ type: 'bar', x: 'theme', y: 'insights', split_by: null, filters: [], limit: 12, title: null, since: null, until: null, resources: [], ...patch }) as ChartSpec
const tile = (id: string, s: ChartSpec | null = spec(), layout = { x: 0, y: 0, w: 6, h: 7 }): Tile => ({ id, kind: s ? 'chart' : 'matrix', title: id, prompt: null, spec: s, layout })
const page = (patch: Partial<Page> = {}): Page => ({ filters: [], since: null, until: null, ...patch })
const doc = (...tiles: Tile[]): Doc => ({ ...EMPTY_DOC, tiles })

describe('effectiveSpec', () => {
  it('is the tile\'s own spec when nothing else narrows it', () => {
    expect(effectiveSpec(tile('a'), page(), null)).toMatchObject({ x: 'theme', filters: [], since: null, until: null })
  })

  it('adds the page\'s filters and dates', () => {
    const s = effectiveSpec(tile('a'), page({ filters: [{ field: 'sentiment', values: ['Negative'] }], since: '2026-10-01', until: '2026-10-31' }), null)!
    expect(s.filters).toEqual([{ field: 'sentiment', values: ['negative'] }])
    expect([s.since, s.until]).toEqual(['2026-10-01', '2026-10-31'])
  })

  it('keeps a filter of the tile\'s own as well', () => {
    const own = tile('a', spec({ filters: [{ field: 'segment', values: ['free'] }] }))
    const s = effectiveSpec(own, page({ filters: [{ field: 'sentiment', values: ['negative'] }] }), null)!
    expect(s.filters).toHaveLength(2)
    expect(s.filters).toEqual(expect.arrayContaining([{ field: 'segment', values: ['free'] }, { field: 'sentiment', values: ['negative'] }]))
  })

  it('keeps only the values every place allows when a field is filtered in several', () => {
    const own = tile('a', spec({ filters: [{ field: 'segment', values: ['free', 'enterprise'] }] }))
    const s = effectiveSpec(own, page({ filters: [{ field: 'segment', values: ['Enterprise', 'Mid-Market'] }] }), null)!
    expect(s.filters).toEqual([{ field: 'segment', values: ['enterprise'] }])
    expect(s.filters).toHaveLength(1) // one filter per field, as the server requires
  })

  it('returns null when two filters on a field exclude each other, so nothing is asked', () => {
    const own = tile('a', spec({ filters: [{ field: 'segment', values: ['free'] }] }))
    expect(effectiveSpec(own, page({ filters: [{ field: 'segment', values: ['enterprise'] }] }), null)).toBeNull()
  })

  it('applies what was clicked in another chart, but never to the chart that was clicked', () => {
    const cross: Cross = { sourceId: 'a', field: 'segment', values: ['enterprise'] }
    expect(effectiveSpec(tile('b'), page(), cross)!.filters).toEqual([{ field: 'segment', values: ['enterprise'] }])
    expect(effectiveSpec(tile('a'), page(), cross)!.filters).toEqual([])
  })

  it('narrows a click against a page filter on the same field, and gives null when they cannot both hold', () => {
    const cross: Cross = { sourceId: 'a', field: 'segment', values: ['enterprise'] }
    expect(effectiveSpec(tile('b'), page({ filters: [{ field: 'segment', values: ['enterprise', 'free'] }] }), cross)!.filters).toEqual([{ field: 'segment', values: ['enterprise'] }])
    expect(effectiveSpec(tile('b'), page({ filters: [{ field: 'segment', values: ['free'] }] }), cross)).toBeNull()
  })

  it('takes the latest start and the earliest end of all the dates', () => {
    const own = tile('a', spec({ since: '2026-10-05', until: '2026-10-25' }))
    const s = effectiveSpec(own, page({ since: '2026-10-01', until: '2026-10-20' }), { sourceId: 'x', since: '2026-10-10', until: '2026-10-16' })!
    expect([s.since, s.until]).toEqual(['2026-10-10', '2026-10-16'])
  })

  it('gives null when the dates cannot overlap', () => {
    expect(effectiveSpec(tile('a'), page({ since: '2026-10-20', until: '2026-10-25' }), { sourceId: 'x', since: '2026-10-01', until: '2026-10-07' })).toBeNull()
  })

  it('has nothing to run for the matrix', () => {
    expect(effectiveSpec(tile('m', null), page(), null)).toBeNull()
  })

  it('does not change the tile\'s own spec', () => {
    const own = tile('a')
    effectiveSpec(own, page({ filters: [{ field: 'kind', values: ['pain_point'] }] }), null)
    expect(own.spec!.filters).toEqual([])
  })
})

describe('specKey', () => {
  it('is the same for specs that mean the same', () => {
    const a = spec({ filters: [{ field: 'segment', values: ['Free', 'enterprise'] }, { field: 'kind', values: ['pain_point'] }] })
    const b = spec({ filters: [{ field: 'kind', values: ['pain_point'] }, { field: 'segment', values: ['enterprise', 'free'] }], since: null, resources: [] })
    expect(specKey(a)).toBe(specKey(b))
    expect(specKey(spec({ since: undefined as never }))).toBe(specKey(spec()))
  })

  it('tells different specs apart', () => {
    expect(specKey(spec({ x: 'segment' }))).not.toBe(specKey(spec()))
    expect(specKey(spec({ since: '2026-10-01' }))).not.toBe(specKey(spec()))
    expect(specKey(spec({ limit: 5 }))).not.toBe(specKey(spec()))
    expect(specKey(spec({ filters: [{ field: 'kind', values: ['pain_point'] }] }))).not.toBe(specKey(spec()))
  })

  it('ignores the title, which does not change the numbers', () => {
    expect(specKey(spec({ title: 'A' }))).toBe(specKey(spec({ title: 'B' })))
  })
})

describe('clicking a chart', () => {
  const bars = tile('a', spec({ x: 'segment' }))

  it('filters the others to the value clicked, as a lowercase value the server matches', () => {
    expect(clickToFilter(bars, 'Enterprise', null)).toEqual({ sourceId: 'a', field: 'segment', values: ['enterprise'] })
  })

  it('clicking the same value again clears it', () => {
    const on = clickToFilter(bars, 'Enterprise', null)
    expect(clickToFilter(bars, 'Enterprise', on)).toBeNull()
  })

  it('clicking another value changes it', () => {
    expect(clickToFilter(bars, 'Free', clickToFilter(bars, 'Enterprise', null))).toEqual({ sourceId: 'a', field: 'segment', values: ['free'] })
  })

  it('with Ctrl or Cmd, adds a value to the same filter and takes one off again', () => {
    const one = clickToFilter(bars, 'Enterprise', null)
    const two = clickToFilter(bars, 'Free', one, true)
    expect(two).toEqual({ sourceId: 'a', field: 'segment', values: ['enterprise', 'free'] })
    expect(clickToFilter(bars, 'Enterprise', two, true)).toEqual({ sourceId: 'a', field: 'segment', values: ['free'] })
    expect(clickToFilter(bars, 'Free', clickToFilter(bars, 'Enterprise', null), true)).toEqual(two)
    expect(clickToFilter(bars, 'Free', { sourceId: 'a', field: 'segment', values: ['free'] }, true)).toBeNull() // the last one off clears it
  })

  it('does not mix up a click from another chart', () => {
    const other: Cross = { sourceId: 'z', field: 'segment', values: ['enterprise'] }
    expect(clickToFilter(bars, 'Free', other, true)).toEqual({ sourceId: 'a', field: 'segment', values: ['free'] }) // starts afresh
  })

  it('turns a week into that week\'s seven days, and clicking it again clears it', () => {
    const weeks = tile('w', spec({ x: 'week', type: 'line' }))
    const on = clickToFilter(weeks, '2026-10-12', null)
    expect(on).toEqual({ sourceId: 'w', since: '2026-10-12', until: '2026-10-18' })
    expect(clickToFilter(weeks, '2026-10-12', on)).toBeNull()
    expect(clickToFilter(weeks, '2026-12-28', null)).toMatchObject({ until: '2027-01-03' }) // across a year end
  })

  it('does nothing for the pie\'s "Other" slice, which is not a real value', () => {
    expect(clickToFilter(tile('p', spec({ type: 'pie', x: 'source_type' })), 'Other', null)).toBeNull()
  })

  it('does nothing for the matrix tile', () => {
    expect(clickToFilter(tile('m', null), 'x', null)).toBeNull()
  })

  it('picks a theme from the matrix, and again to clear it', () => {
    const on = themeCross('matrix', 'Slow export', null)
    expect(on).toEqual({ sourceId: 'matrix', field: 'theme', values: ['slow export'] })
    expect(themeCross('matrix', 'Slow export', on)).toBeNull()
    expect(themeCross('matrix', 'Other theme', on)).toEqual({ sourceId: 'matrix', field: 'theme', values: ['other theme'] })
  })

  it('says what is selected in words', () => {
    expect(describeCross({ sourceId: 'a', field: 'kind', values: ['pain_point', 'feature_request'] })).toBe('kind: Pain point, Feature request')
    expect(describeCross({ sourceId: 'a', since: '2026-10-12', until: '2026-10-18' })).toBe('week of 2026-10-12')
  })
})

describe('the standard dashboard', () => {
  const presets = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, title: `Chart ${key}`, spec: spec() }))

  it('puts the matrix across the top and the presets two to a row beneath it', () => {
    const d = defaultDashboard(presets)
    expect(d.tiles[0]).toMatchObject({ id: 'matrix', kind: 'matrix', layout: { x: 0, y: 0, w: 12 } })
    expect(d.tiles.slice(1).map((t) => [t.layout.x, t.layout.y])).toEqual([[0, 9], [6, 9], [0, 16], [6, 16], [0, 23]])
    expect(d.tiles.slice(1).map((t) => t.title)).toEqual(presets.map((p) => p.title))
  })

  it('leaves the matrix out when there is nothing to put in it, and the charts start at the top', () => {
    const d = defaultDashboard(presets, false)
    expect(d.tiles.some((t) => t.kind === 'matrix')).toBe(false)
    expect(d.tiles[0].layout.y).toBe(0)
  })

  it('is a valid document: unique ids, every tile inside the grid', () => {
    const d = defaultDashboard(presets)
    expect(new Set(d.tiles.map((t) => t.id)).size).toBe(d.tiles.length)
    for (const t of d.tiles) expect(t.layout.x + t.layout.w).toBeLessThanOrEqual(COLUMNS)
  })
})

describe('changing a dashboard', () => {
  const base = doc(tile('a', spec(), { x: 0, y: 0, w: 6, h: 7 }), tile('b', spec(), { x: 6, y: 0, w: 6, h: 7 }))

  it('adds a chart at the top left and moves the rest down to make room', () => {
    const d = addChartTile(base, { spec: spec({ x: 'segment' }), title: 'New', prompt: 'segments' }, 'n')
    expect(d.tiles[0]).toMatchObject({ id: 'n', title: 'New', prompt: 'segments', layout: { x: 0, y: 0, w: 6, h: 7 } })
    expect(d.tiles.slice(1).map((t) => t.layout.y)).toEqual([7, 7])
    expect(base.tiles.map((t) => t.layout.y)).toEqual([0, 0]) // the original is untouched
  })

  it('names a new chart after its spec when it has no title of its own', () => {
    expect(addChartTile(base, { spec: spec({ title: 'From the spec' }) }, 'n').tiles[0].title).toBe('From the spec')
  })

  it('adds a forecast tile the same way, with its settings', () => {
    const forecast = { metric: 'impact' as const, theme_id: null, segment_id: null, horizon_weeks: 8, narrative: false }
    const d = addForecastTile(base, forecast, 'Weighted pain points per week, 8 weeks ahead', 'f')
    expect(d.tiles[0]).toMatchObject({ id: 'f', kind: 'forecast', title: 'Weighted pain points per week, 8 weeks ahead', forecast, layout: { x: 0, y: 0, w: 6, h: 8 } })
    expect(d.tiles.slice(1).map((t) => t.layout.y)).toEqual([8, 8])
  })

  it('never holds more than 24 tiles', () => {
    let d = doc()
    for (let i = 0; i < 30; i++) d = addChartTile(d, { spec: spec() }, `t${i}`)
    expect(d.tiles).toHaveLength(24)
    expect(d.tiles[0].id).toBe('t29') // the newest are kept
  })

  it('removes and edits a tile by id', () => {
    expect(removeTile(base, 'a').tiles.map((t) => t.id)).toEqual(['b'])
    expect(setTile(base, 'a', { title: 'Renamed' }).tiles[0].title).toBe('Renamed')
    expect(setTile(base, 'a', { title: 'Renamed' }).tiles[1].title).toBe('b')
  })

  it('applies the positions the grid reports', () => {
    const d = withLayout(base, [{ i: 'a', x: 3, y: 2, w: 4, h: 5 }, { i: 'b', x: 6, y: 0, w: 6, h: 7 }, { i: 'ghost', x: 0, y: 0, w: 1, h: 1 }])
    expect(d.tiles[0].layout).toEqual({ x: 3, y: 2, w: 4, h: 5 })
    expect(d.tiles[1]).toBe(base.tiles[1]) // unchanged tiles are the same objects
  })

  it('gives back the same document when the grid reports what it already has, so that is never an edit', () => {
    expect(withLayout(base, base.tiles.map((t) => ({ i: t.id, ...t.layout })))).toBe(base)
  })

  it('keeps whatever the grid reports inside the grid', () => {
    const l = withLayout(base, [{ i: 'a', x: 10, y: -3, w: 99, h: 99 }]).tiles[0].layout
    expect(l).toEqual({ x: 0, y: 0, w: 12, h: 16 })
    expect(clampLayout({ x: 11, y: 600, w: 0, h: 0 })).toEqual({ x: 11, y: 500, w: 1, h: 2 })
    expect(clampLayout({ x: 9, y: 0, w: 6, h: 7 })).toMatchObject({ x: 6, w: 6 }) // pulled in so it still fits
  })
})

describe('arranging by menu', () => {
  const one = doc(tile('a', spec(), { x: 4, y: 4, w: 4, h: 6 }))
  const at = (how: Parameters<typeof nudgeTile>[2]) => nudgeTile(one, 'a', how).tiles[0].layout

  it('moves a step at a time', () => {
    expect(at('left')).toMatchObject({ x: 3 })
    expect(at('right')).toMatchObject({ x: 5 })
    expect(at('up')).toMatchObject({ y: 3 })
    expect(at('down')).toMatchObject({ y: 5 })
  })

  it('resizes a step at a time', () => {
    expect(at('wider')).toMatchObject({ w: 5 })
    expect(at('narrower')).toMatchObject({ w: 3 })
    expect(at('taller')).toMatchObject({ h: 7 })
    expect(at('shorter')).toMatchObject({ h: 5 })
  })

  it('stops at the edges and at the smallest and largest sizes', () => {
    const corner = (l: Tile['layout'], how: Parameters<typeof nudgeTile>[2]) => nudgeTile(doc(tile('a', spec(), l)), 'a', how).tiles[0].layout
    expect(corner({ x: 0, y: 0, w: 4, h: 6 }, 'left')).toMatchObject({ x: 0 })
    expect(corner({ x: 0, y: 0, w: 4, h: 6 }, 'up')).toMatchObject({ y: 0 })
    expect(corner({ x: 8, y: 0, w: 4, h: 6 }, 'right')).toMatchObject({ x: 8 }) // already against the right edge
    expect(corner({ x: 8, y: 0, w: 4, h: 6 }, 'wider')).toMatchObject({ x: 7, w: 5 }) // widening against the edge keeps it inside
    expect(corner({ x: 0, y: 0, w: 1, h: 2 }, 'narrower')).toMatchObject({ w: 1 })
    expect(corner({ x: 0, y: 0, w: 1, h: 2 }, 'shorter')).toMatchObject({ h: 2 })
    expect(corner({ x: 0, y: 0, w: 12, h: 16 }, 'taller')).toMatchObject({ h: 16 })
  })

  it('leaves other tiles alone', () => {
    const two = doc(tile('a'), tile('b', spec(), { x: 6, y: 0, w: 6, h: 7 }))
    expect(nudgeTile(two, 'a', 'wider').tiles[1]).toBe(two.tiles[1])
  })
})

describe('the one-column order on a phone', () => {
  const grid = doc(tile('c', spec(), { x: 0, y: 8, w: 6, h: 5 }), tile('b', spec(), { x: 6, y: 0, w: 6, h: 4 }), tile('a', spec(), { x: 0, y: 0, w: 6, h: 4 }))

  it('reads top to bottom, left to right', () => {
    expect(inReadingOrder(grid.tiles).map((t) => t.id)).toEqual(['a', 'b', 'c'])
  })

  it('moves a tile before or after its neighbour and lays them out in one column of full width', () => {
    const d = moveInOrder(grid, 'a', 1)
    expect(inReadingOrder(d.tiles).map((t) => t.id)).toEqual(['b', 'a', 'c'])
    expect(d.tiles.every((t) => t.layout.x === 0 && t.layout.w === COLUMNS)).toBe(true)
    expect(inReadingOrder(d.tiles).map((t) => t.layout.y)).toEqual([0, 4, 8]) // stacked by their heights
    expect(inReadingOrder(moveInOrder(grid, 'c', -1).tiles).map((t) => t.id)).toEqual(['a', 'c', 'b'])
  })

  it('does nothing past either end', () => {
    expect(moveInOrder(grid, 'a', -1)).toBe(grid)
    expect(moveInOrder(grid, 'c', 1)).toBe(grid)
    expect(moveInOrder(grid, 'missing', 1)).toBe(grid)
  })
})

describe('small things', () => {
  it('tidies a stored value for reading', () => {
    expect(valueLabel('pain_point')).toBe('Pain point')
    expect(valueLabel('en')).toBe('En')
  })

  it('fills in a dashboard document\'s defaults', () => {
    expect(toDoc(undefined)).toEqual(EMPTY_DOC)
    expect(toDoc({ v: 1 })).toEqual(EMPTY_DOC)
    expect(toDoc({ v: 1, page: { since: '2026-10-01' }, tiles: [tile('a')] }).page).toEqual({ filters: [], since: '2026-10-01', until: null })
  })
})

describe('zooming the grid', () => {
  const sized = (id: string, w: number, h: number, x = 0, y = 0): Tile => tile(id, spec(), { x, y, w, h })

  it('gives a zoomed-out grid more columns, and 100% the saved twelve', () => {
    expect([1, 0.9, 0.8, 0.67, 0.5].map(zoomColumns)).toEqual([12, 13, 15, 18, 24])
    expect(zoomColumns(2)).toBe(12) // never fewer than the saved grid
  })

  it('packs tiles across the width with no gap at the side, and into the room a short tile leaves', () => {
    const placed = packTiles([{ id: 'a', w: 6, h: 6 }, { id: 'b', w: 6, h: 6 }, { id: 'c', w: 6, h: 6 }, { id: 'd', w: 6, h: 3 }], 24)
    expect(placed.map((p) => [p.i, p.x, p.y])).toEqual([['a', 0, 0], ['b', 6, 0], ['c', 12, 0], ['d', 18, 0]]) // four across at 24 columns
    const narrow = packTiles([{ id: 'a', w: 6, h: 8 }, { id: 'b', w: 6, h: 3 }, { id: 'c', w: 6, h: 3 }], 12)
    expect(narrow.map((p) => [p.i, p.x, p.y])).toEqual([['a', 0, 0], ['b', 6, 0], ['c', 6, 3]]) // c tucks under the short b, beside the tall a
  })

  it('shows the saved layout at 100% and the same tiles repacked when zoomed out, in reading order', () => {
    const tiles = [sized('b', 6, 6, 6, 0), sized('a', 6, 6, 0, 0), sized('c', 6, 6, 0, 6)]
    expect(viewLayout(tiles, 12)).toEqual([{ i: 'b', x: 6, y: 0, w: 6, h: 6 }, { i: 'a', x: 0, y: 0, w: 6, h: 6 }, { i: 'c', x: 0, y: 6, w: 6, h: 6 }])
    expect(viewLayout(tiles, 24).map((p) => [p.i, p.x, p.y])).toEqual([['a', 0, 0], ['b', 6, 0], ['c', 12, 0]])
  })

  it('folds a rearranged zoomed grid back into the twelve saved columns by the new reading order and sizes', () => {
    // On a 24-column view the person dragged c to the front and made b wider.
    const folded = unfoldLayout([{ i: 'a', x: 6, y: 0, w: 6, h: 6 }, { i: 'b', x: 12, y: 0, w: 8, h: 6 }, { i: 'c', x: 0, y: 0, w: 6, h: 6 }])
    expect(folded.map((p) => p.i)).toEqual(['c', 'a', 'b'])
    expect(folded.every((p) => p.x >= 0 && p.x + p.w <= 12 && p.w >= 1)).toBe(true) // always a valid saved layout
    expect(folded.find((p) => p.i === 'b')?.w).toBe(8)
    expect(folded[0]).toMatchObject({ i: 'c', x: 0, y: 0 })
  })

  it('keeps tiles in the sizes a saved dashboard gave them across a zoom and back', () => {
    const tiles = [sized('a', 4, 5, 0, 0), sized('b', 8, 7, 4, 0), sized('c', 12, 6, 0, 7)]
    const there = viewLayout(tiles, 18)
    expect(there.map((p) => [p.i, p.w, p.h])).toEqual([['a', 4, 5], ['b', 8, 7], ['c', 12, 6]])
    const back = unfoldLayout(there)
    expect(back.map((p) => [p.i, p.w, p.h])).toEqual([['a', 4, 5], ['b', 8, 7], ['c', 12, 6]])
  })
})
