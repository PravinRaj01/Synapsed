import type { ChartSpec } from '../charts'
import { effectiveSpec, type Filter, type Tile } from '../dashboard'
import type { Source } from '../vaultLogic'
import type { Config } from './registry'

/**
 * The part of a campaign a node works on: which sources, and what to keep of the pain points found in them. Source and
 * Filter nodes work this out in the browser from the sources list, so it costs the server nothing.
 */
export type Slice = {
  ids: string[]
  filters: Filter[]
  since: string | null
  until: string | null
}

export const MAX_SCOPED = 200 // the most sources a chart query can be limited to

const approved = (s: Source) => s.status === 'approved'

/** What a Source node starts with: approved sources only (the others cannot be analysed yet). */
export function sourceSlice(config: Config<'source'> | undefined, sources: Source[]): Slice {
  const c = config ?? { mode: 'all' }
  let pool = sources.filter(approved)
  if (c.mode === 'pick') {
    const picked = new Set(c.resource_ids ?? [])
    pool = pool.filter((s) => picked.has(s.id))
  } else if (c.mode === 'filter') {
    pool = keep(pool, c.segment_ids, c.source_types, c.languages)
  }
  return { ids: pool.map((s) => s.id), filters: [], since: null, until: null }
}

/** Sources that match each rule that has any values (a rule left empty keeps everything). */
function keep(pool: Source[], segmentIds?: string[], types?: string[], languages?: string[]): Source[] {
  return pool.filter(
    (s) =>
      (!segmentIds?.length || (s.segment_id !== null && segmentIds.includes(s.segment_id))) &&
      (!types?.length || types.includes(s.source_type)) &&
      (!languages?.length || (s.language !== null && languages.includes(s.language))),
  )
}

const lower = (values: string[]) => values.map((v) => v.toLowerCase())

/** Combine filters on the same field: only values every one allows survive (an empty result matches nothing). */
function merge(filters: Filter[], more: Filter[]): Filter[] {
  const out = new Map<Filter['field'], string[]>()
  for (const f of [...filters, ...more]) {
    const have = out.get(f.field)
    out.set(f.field, have ? have.filter((v) => lower(f.values).includes(v)) : lower(f.values))
  }
  return [...out].map(([field, values]) => ({ field, values }))
}

const laterDay = (a: string | null, b: string | null) => (a && b ? (a >= b ? a : b) : (a ?? b))
const earlierDay = (a: string | null, b: string | null) => (a && b ? (a <= b ? a : b) : (a ?? b))

/** What a Filter node does to the slice that reaches it: narrows the sources, and adds rules for the pain points. */
export function filterSlice(slice: Slice, config: Config<'filter'> | undefined, sources: Source[], themeLabel: (id: string) => string | undefined): Slice {
  const c = config ?? {}
  const byId = new Map(sources.map((s) => [s.id, s]))
  const pool = keep(slice.ids.flatMap((id) => byId.get(id) ?? []), c.segment_ids, c.source_types, c.languages)
  const rules: Filter[] = []
  if (c.sentiments?.length) rules.push({ field: 'sentiment', values: c.sentiments })
  if (c.kinds?.length) rules.push({ field: 'kind', values: c.kinds })
  if (c.severities?.length) rules.push({ field: 'severity', values: c.severities.map(String) })
  if (c.theme_ids?.length) rules.push({ field: 'theme', values: c.theme_ids.flatMap((id) => themeLabel(id) ?? []) })
  return {
    ids: pool.map((s) => s.id),
    filters: merge(slice.filters, rules),
    since: laterDay(slice.since, c.since ?? null),
    until: earlierDay(slice.until, c.until ?? null),
  }
}

/**
 * The chart spec for this slice: the node's own spec, narrowed by the slice's pain-point rules and limited to its
 * sources. Returns null when nothing can match (no sources, rules that exclude each other, dates the wrong way round),
 * so no request is made. `allApproved` says how many approved sources there are: a slice that is all of them needs no
 * limit, and more than a query can be limited to is refused with a reason.
 */
export function sliceSpec(spec: ChartSpec, slice: Slice, allApproved: number): ChartSpec | { error: string } | null {
  if (slice.ids.length === 0) return null
  if (slice.filters.some((f) => f.values.length === 0)) return null
  const tile = { id: 'node', kind: 'chart', spec, layout: { x: 0, y: 0, w: 1, h: 2 } } as Tile
  const narrowed = effectiveSpec(tile, { filters: slice.filters, since: slice.since, until: slice.until }, null)
  if (!narrowed) return null
  if (slice.ids.length === allApproved) return { ...narrowed, resources: [] } // everything: no limit needed
  if (slice.ids.length > MAX_SCOPED) return { error: `A chart can look at up to ${MAX_SCOPED} chosen sources; this slice has ${slice.ids.length}. Filter it down or use all sources.` }
  return { ...narrowed, resources: slice.ids }
}

export const describeSlice = (slice: Slice) => `${slice.ids.length} ${slice.ids.length === 1 ? 'source' : 'sources'}${slice.filters.length || slice.since || slice.until ? ', with rules on what is kept' : ''}`

/**
 * The sources a forecast or what-if is limited to: an empty list for every source (no limit needed), the slice's own
 * sources otherwise, or an error when there are more than a query can be limited to. Callers handle an empty slice
 * themselves (an empty list here means "everything", so it must never be sent for a slice with no sources).
 */
export function scopeIds(slice: Slice, allApproved: number): string[] | { error: string } {
  if (slice.ids.length === allApproved) return []
  if (slice.ids.length > MAX_SCOPED) return { error: `A forecast can follow up to ${MAX_SCOPED} chosen sources; this slice has ${slice.ids.length}. Filter it down or use all sources.` }
  return slice.ids
}

/** Whether a slice carries rules about the pain points themselves (sentiment, severity, themes, dates). */
export const hasPainPointRules = (slice: Slice) => slice.filters.length > 0 || !!slice.since || !!slice.until
