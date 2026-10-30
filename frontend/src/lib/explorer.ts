import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from '@/lib/api'

export type InsightRow = components['schemas']['InsightRowOut']
export type InsightPage = components['schemas']['InsightPageOut']

export const PAGE_SIZE = 25

export const KINDS = ['pain_point', 'feature_request'] as const
export const SENTIMENTS = ['negative', 'neutral', 'positive'] as const
export const SORTS = ['severity', 'newest', 'theme'] as const
export type Kind = (typeof KINDS)[number]
export type Sentiment = (typeof SENTIMENTS)[number]
export type Sort = (typeof SORTS)[number]

export const KIND_LABEL: Record<Kind, string> = { pain_point: 'Pain point', feature_request: 'Feature request' }
export const SORT_LABEL: Record<Sort, string> = { severity: 'Most severe', newest: 'Newest', theme: 'Theme' }

/** What the explorer is showing: every filter, the order and the page. All of it lives in the address. */
export type Filters = {
  q: string
  theme: string // a theme id, or '' for all
  segment: string // a segment id, 'none', or '' for all
  severity: number // the lowest severity to show, 1 to 5
  kind: Kind | ''
  sentiment: Sentiment | ''
  sort: Sort
  page: number // from 1
}

export const NO_FILTERS: Filters = { q: '', theme: '', segment: '', severity: 1, kind: '', sentiment: '', sort: 'severity', page: 1 }

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | '' => (list.includes(value as T) ? (value as T) : '')

/** Read the filters from an address, ignoring anything it does not recognise. */
export function filtersFromParams(p: URLSearchParams): Filters {
  const severity = Number(p.get('severity'))
  const page = Number(p.get('page'))
  return {
    q: (p.get('q') ?? '').slice(0, 200),
    theme: p.get('theme') ?? '',
    segment: p.get('segment') ?? '',
    severity: Number.isInteger(severity) && severity >= 1 && severity <= 5 ? severity : 1,
    kind: oneOf(KINDS, p.get('kind')),
    sentiment: oneOf(SENTIMENTS, p.get('sentiment')),
    sort: oneOf(SORTS, p.get('sort')) || 'severity',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  }
}

/** Write only what differs from the defaults, so a plain address means "everything". */
export function paramsFromFilters(f: Filters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.theme) p.set('theme', f.theme)
  if (f.segment) p.set('segment', f.segment)
  if (f.severity > 1) p.set('severity', String(f.severity))
  if (f.kind) p.set('kind', f.kind)
  if (f.sentiment) p.set('sentiment', f.sentiment)
  if (f.sort !== NO_FILTERS.sort) p.set('sort', f.sort)
  if (f.page > 1) p.set('page', String(f.page))
  return p
}

/** How many filters are narrowing the list (the order and the page do not count). */
export const activeFilters = (f: Filters) => [f.q.trim(), f.theme, f.segment, f.severity > 1, f.kind, f.sentiment].filter(Boolean).length

/** "Showing 26 to 50 of 140", or what to do when nothing is left. */
export function rangeText(total: number, page: number, size = PAGE_SIZE): string {
  if (total === 0) return 'No pain points match'
  const from = (page - 1) * size + 1
  return `Showing ${from} to ${Math.min(total, from + size - 1)} of ${total}`
}

export const pageCount = (total: number, size = PAGE_SIZE) => Math.max(1, Math.ceil(total / size))

export function useInsights(campaignId: string | null | undefined, f: Filters) {
  return useQuery({
    queryKey: ['insights', campaignId, f],
    enabled: !!campaignId,
    placeholderData: keepPreviousData, // keep the old rows on screen while the next page arrives
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/campaigns/{campaign_id}/insights', {
          params: {
            path: { campaign_id: campaignId! },
            query: {
              theme_id: f.theme || undefined,
              segment_id: f.segment || undefined,
              severity_min: f.severity,
              kind: f.kind || undefined,
              sentiment: f.sentiment || undefined,
              q: f.q.trim() || undefined,
              sort: f.sort,
              limit: PAGE_SIZE,
              offset: (f.page - 1) * PAGE_SIZE,
            },
          },
        }),
      ),
  })
}

/** The roadmap card to open for each theme: its highest-scoring card when it has more than one. */
export function cardsByTheme(items: { id: string; theme_id: string | null; ice_score: number }[]): Record<string, string> {
  const best: Record<string, { id: string; score: number }> = {}
  for (const i of items) if (i.theme_id && (!best[i.theme_id] || i.ice_score > best[i.theme_id].score)) best[i.theme_id] = { id: i.id, score: i.ice_score }
  return Object.fromEntries(Object.entries(best).map(([theme, b]) => [theme, b.id]))
}
