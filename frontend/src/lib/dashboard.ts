import type { ChartSpec, PresetChart } from './charts'
import type { DashboardDoc } from './canvases'

export type Tile = NonNullable<DashboardDoc['tiles']>[number]
export type Layout = Tile['layout']
export type Filter = NonNullable<ChartSpec['filters']>[number]
export type FilterField = Filter['field']
export type Page = { filters: Filter[]; since: string | null; until: string | null }
/** A dashboard document with its defaults filled in, so the code never has to ask whether a list is there. */
export type Doc = { v: 1; page: Page; tiles: Tile[] }

export function toDoc(raw: DashboardDoc | null | undefined): Doc {
  return { v: 1, page: { filters: raw?.page?.filters ?? [], since: raw?.page?.since ?? null, until: raw?.page?.until ?? null }, tiles: raw?.tiles ?? [] }
}

export const COLUMNS = 12
export const ROW_HEIGHT = 48 // px per grid row; a tile of height 6 is about 330 px with its gaps
export const MAX_TILES = 24
const MAX_ROWS = 500
const MIN_H = 2
const MAX_H = 16

export const FIELD_LABEL: Record<FilterField, string> = {
  theme: 'Theme', segment: 'Segment', sentiment: 'Sentiment', kind: 'Kind', severity: 'Severity', use_case: 'Use case', source_type: 'Source type', language: 'Language',
}
export const FILTER_FIELDS = Object.keys(FIELD_LABEL) as FilterField[]

/** The values some fields always have; the rest come from the campaign (the facets). */
export const FIXED_OPTIONS: Partial<Record<FilterField, string[]>> = {
  sentiment: ['positive', 'neutral', 'negative'],
  kind: ['pain_point', 'feature_request'],
  severity: ['1', '2', '3', '4', '5'],
}

/** A value as people read it: "pain_point" as "Pain point". */
export function valueLabel(value: string): string {
  const spaced = value.replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** What clicking a bar, slice or point filters the other charts to. It lives for the visit and is never saved. */
export type Cross = { sourceId: string; field?: FilterField; values?: string[]; since?: string; until?: string }

const lower = (values: string[]) => values.map((v) => v.trim().toLowerCase())

/** Values allowed by every list given: the first list narrowed by each of the others. */
function intersect(lists: string[][]): string[] {
  return lists.reduce((all, next) => all.filter((v) => next.includes(v)))
}

const dayBefore = (a?: string | null, b?: string | null) => (a && b ? (a <= b ? a : b) : (a ?? b ?? null))
const dayAfter = (a?: string | null, b?: string | null) => (a && b ? (a >= b ? a : b) : (a ?? b ?? null))

/**
 * The spec a tile actually runs: its own, narrowed by the page's filters and dates and by what was clicked in another
 * chart. A field filtered in several places keeps only the values every place allows. Returns null when nothing can
 * match (two filters that exclude each other, or dates the wrong way round), so no request is made.
 */
export function effectiveSpec(tile: Tile, page: Page, cross: Cross | null): ChartSpec | null {
  if (!tile.spec) return null
  const own = tile.spec
  const byField = new Map<FilterField, string[][]>()
  const add = (field: FilterField, values: string[]) => byField.set(field, [...(byField.get(field) ?? []), lower(values)])
  for (const f of page.filters) add(f.field, f.values)
  for (const f of own.filters ?? []) add(f.field, f.values)
  const crossApplies = cross && cross.sourceId !== tile.id
  if (crossApplies && cross.field && cross.values?.length) add(cross.field, cross.values)

  const filters: Filter[] = []
  for (const [field, lists] of byField) {
    const values = intersect(lists)
    if (values.length === 0) return null
    filters.push({ field, values })
  }
  const since = dayAfter(dayAfter(page.since, own.since), crossApplies ? cross.since : null)
  const until = dayBefore(dayBefore(page.until, own.until), crossApplies ? cross.until : null)
  if (since && until && since > until) return null
  return { ...own, filters, since: since ?? null, until: until ?? null }
}

/** A stable text for a spec, equal for specs that mean the same (so the charts cache by it and the server sees fewer requests). */
export function specKey(spec: ChartSpec): string {
  return JSON.stringify([
    spec.type, spec.x, spec.y, spec.split_by ?? null, spec.limit, spec.since ?? null, spec.until ?? null,
    [...(spec.resources ?? [])].sort(),
    [...(spec.filters ?? [])].map((f) => [f.field, [...lower(f.values)].sort()]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ])
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * What a click on `label` in a chart filters the others to. A week becomes that week's dates. "Other" (the pie's fold of
 * its small slices) is not a real value, so it filters nothing. Clicking the same thing again clears it; with `additive`
 * (Ctrl or Cmd) another value is added to or taken off the same filter.
 */
export function clickToFilter(tile: Tile, label: string, current: Cross | null, additive = false): Cross | null {
  const spec = tile.spec
  if (!spec) return null
  if (spec.x === 'week') {
    const same = current?.sourceId === tile.id && current.since === label
    return same ? null : { sourceId: tile.id, since: label, until: addDays(label, 6) }
  }
  if (label === 'Other' && spec.type === 'pie') return null
  const field = spec.x as FilterField
  const value = label.toLowerCase()
  const mine = current && current.sourceId === tile.id && current.field === field ? current : null
  const here = mine?.values ?? []
  if (additive && here.length) {
    const values = here.includes(value) ? here.filter((v) => v !== value) : [...here, value]
    return values.length ? { sourceId: tile.id, field, values } : null
  }
  return here.length === 1 && here[0] === value ? null : { sourceId: tile.id, field, values: [value] }
}

/** The matrix: a dot picks one theme (by name, as the chart filters match on names). */
export function themeCross(tileId: string, label: string, current: Cross | null): Cross | null {
  return current?.sourceId === tileId && current.values?.length === 1 && current.values[0] === label.toLowerCase()
    ? null
    : { sourceId: tileId, field: 'theme', values: [label.toLowerCase()] }
}

export function describeCross(cross: Cross): string {
  if (cross.since) return `week of ${cross.since}`
  return `${FIELD_LABEL[cross.field!].toLowerCase()}: ${(cross.values ?? []).map(valueLabel).join(', ')}`
}

// ---------------------------------------------------------------- building and arranging a dashboard

export const EMPTY_DOC: Doc = { v: 1, page: { filters: [], since: null, until: null }, tiles: [] }

/** The standard dashboard: the matrix across the top, then the preset charts two to a row. */
export function defaultDashboard(presets: Pick<PresetChart, 'key' | 'title' | 'spec'>[], withMatrix = true): Doc {
  const tiles: Tile[] = []
  let y = 0
  if (withMatrix) {
    tiles.push({ id: 'matrix', kind: 'matrix', title: 'Opportunity matrix', prompt: null, spec: null, layout: { x: 0, y: 0, w: COLUMNS, h: 9 } })
    y = 9
  }
  presets.slice(0, MAX_TILES - tiles.length).forEach((p, i) => {
    tiles.push({ id: `preset-${p.key}`, kind: 'chart', title: p.title ?? p.key, prompt: null, spec: p.spec, layout: { x: (i % 2) * 6, y: y + Math.floor(i / 2) * 7, w: 6, h: 7 } })
  })
  return { ...EMPTY_DOC, tiles }
}

let counter = 0
export const newTileId = () => `chart-${Date.now().toString(36)}-${(counter++).toString(36)}`

/** A chart asked for in words goes to the top left; everything else moves down to make room. */
export function addChartTile(doc: Doc, chart: { spec: ChartSpec; title?: string | null; prompt?: string | null }, id = newTileId()): Doc {
  const h = 7
  const tile: Tile = { id, kind: 'chart', title: chart.title ?? chart.spec.title ?? null, prompt: chart.prompt ?? null, spec: chart.spec, layout: { x: 0, y: 0, w: 6, h } }
  const moved = doc.tiles.map((t) => ({ ...t, layout: { ...t.layout, y: Math.min(MAX_ROWS, t.layout.y + h) } }))
  return { ...doc, tiles: [tile, ...moved].slice(0, MAX_TILES) }
}

/** A forecast as a tile (it covers the whole campaign, so the page filters do not apply to it). It goes to the top, like a new chart. */
export function addForecastTile(doc: Doc, forecast: NonNullable<Tile['forecast']>, title: string, id = newTileId()): Doc {
  const h = 8
  const tile: Tile = { id, kind: 'forecast', title, forecast, layout: { x: 0, y: 0, w: 6, h } }
  const moved = doc.tiles.map((t) => ({ ...t, layout: { ...t.layout, y: Math.min(MAX_ROWS, t.layout.y + h) } }))
  return { ...doc, tiles: [tile, ...moved].slice(0, MAX_TILES) }
}

export const removeTile = (doc: Doc, id: string): Doc => ({ ...doc, tiles: doc.tiles.filter((t) => t.id !== id) })
export const setTile = (doc: Doc, id: string, change: Partial<Tile>): Doc => ({ ...doc, tiles: doc.tiles.map((t) => (t.id === id ? { ...t, ...change } : t)) })

/**
 * Apply the positions the grid reports after a drag or resize. When they are the positions already held, the same
 * document comes back, so the grid reporting its layout never counts as an edit (and never causes a save).
 */
export function withLayout(doc: Doc, items: ReadonlyArray<{ i: string; x: number; y: number; w: number; h: number }>): Doc {
  const at = new Map(items.map((l) => [l.i, l]))
  let changed = false
  const tiles = doc.tiles.map((t) => {
    const l = at.get(t.id)
    if (!l) return t
    const next = clampLayout({ x: l.x, y: l.y, w: l.w, h: l.h })
    if (next.x === t.layout.x && next.y === t.layout.y && next.w === t.layout.w && next.h === t.layout.h) return t
    changed = true
    return { ...t, layout: next }
  })
  return changed ? { ...doc, tiles } : doc
}

export function clampLayout(l: Layout): Layout {
  const w = Math.min(COLUMNS, Math.max(1, Math.round(l.w)))
  return { w, h: Math.min(MAX_H, Math.max(MIN_H, Math.round(l.h))), x: Math.min(COLUMNS - w, Math.max(0, Math.round(l.x))), y: Math.min(MAX_ROWS, Math.max(0, Math.round(l.y))) }
}

export type Nudge = 'left' | 'right' | 'up' | 'down' | 'wider' | 'narrower' | 'taller' | 'shorter'
export const NUDGE_LABEL: Record<Nudge, string> = { left: 'Move left', right: 'Move right', up: 'Move up', down: 'Move down', wider: 'Wider', narrower: 'Narrower', taller: 'Taller', shorter: 'Shorter' }

/** The keyboard and phone way to arrange a tile: a step at a time, always staying inside the grid. */
export function nudgeTile(doc: Doc, id: string, how: Nudge): Doc {
  const step: Record<Nudge, Partial<Layout>> = { left: { x: -1 }, right: { x: 1 }, up: { y: -1 }, down: { y: 1 }, wider: { w: 1 }, narrower: { w: -1 }, taller: { h: 1 }, shorter: { h: -1 } }[how] as never
  return {
    ...doc,
    tiles: doc.tiles.map((t) => {
      if (t.id !== id) return t
      const d = step as { x?: number; y?: number; w?: number; h?: number }
      return { ...t, layout: clampLayout({ x: t.layout.x + (d.x ?? 0), y: t.layout.y + (d.y ?? 0), w: t.layout.w + (d.w ?? 0), h: t.layout.h + (d.h ?? 0) }) }
    }),
  }
}

/** Reading order, top to bottom then left to right: how a phone stacks the tiles. */
export function inReadingOrder(tiles: Tile[]): Tile[] {
  return [...tiles].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x)
}

// ---------------------------------------------------------------- zoom

/** One tile's place on a grid: the units are columns and rows of that grid. */
export type Placed = { i: string; x: number; y: number; w: number; h: number }

/**
 * How many columns the grid has at a zoom. Zooming out adds columns while every tile keeps its size in columns, so tiles
 * get smaller and more of them fit across; 100% is the saved 12 columns.
 */
export const zoomColumns = (zoom: number): number => Math.max(COLUMNS, Math.round(COLUMNS / Math.min(1, Math.max(0.25, zoom))))

/**
 * Put tiles on a grid of any width, one after another in the order given: each goes where it sits lowest, leftmost on a
 * tie, so there are no gaps to the side and tiles fill the room a taller neighbour leaves.
 */
export function packTiles(order: ReadonlyArray<{ id: string; w: number; h: number }>, cols: number): Placed[] {
  const heights = new Array<number>(cols).fill(0)
  return order.map(({ id, w, h }) => {
    const width = Math.min(Math.max(1, w), cols)
    let bestX = 0
    let bestY = Infinity
    for (let x = 0; x + width <= cols; x++) {
      const y = Math.max(...heights.slice(x, x + width))
      if (y < bestY) {
        bestY = y
        bestX = x
      }
    }
    for (let x = bestX; x < bestX + width; x++) heights[x] = bestY + h
    return { i: id, x: bestX, y: bestY, w: width, h }
  })
}

/** What the grid shows at a zoom: at 100% the saved layout, zoomed out the same tiles repacked across the wider grid. */
export function viewLayout(tiles: Tile[], cols: number): Placed[] {
  if (cols === COLUMNS) return tiles.map((t) => ({ i: t.id, ...t.layout }))
  return packTiles(inReadingOrder(tiles).map((t) => ({ id: t.id, w: t.layout.w, h: t.layout.h })), cols)
}

/**
 * Turn what a person did on the zoomed grid back into the saved 12-column layout: the tiles in the order they now read
 * (top to bottom, then left to right) at the sizes they now have, packed across the 12 columns.
 */
export function unfoldLayout(items: ReadonlyArray<Placed>): Placed[] {
  const order = [...items].sort((a, b) => a.y - b.y || a.x - b.x).map((l) => {
    const size = clampLayout({ x: 0, y: 0, w: l.w, h: l.h })
    return { id: l.i, w: size.w, h: size.h }
  })
  return packTiles(order, COLUMNS)
}

/** Phones have one column: move a tile before or after its neighbour in reading order. */
export function moveInOrder(doc: Doc, id: string, direction: -1 | 1): Doc {
  const ordered = inReadingOrder(doc.tiles)
  const from = ordered.findIndex((t) => t.id === id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= ordered.length) return doc
  ;[ordered[from], ordered[to]] = [ordered[to], ordered[from]]
  let y = 0
  const placed = ordered.map((t) => {
    const next = { ...t, layout: { ...t.layout, x: 0, w: COLUMNS, y } }
    y += t.layout.h
    return next
  })
  return { ...doc, tiles: placed }
}

export const ownFilterCount = (tile: Tile) => tile.spec?.filters?.length ?? 0
export const pageFilterCount = (page: Page) => page.filters.length + (page.since || page.until ? 1 : 0)

/** Whether the person has changed anything from the standard layout (so a first save is worth making). */
export const sameDoc = (a: Doc, b: Doc) => JSON.stringify(a) === JSON.stringify(b)
