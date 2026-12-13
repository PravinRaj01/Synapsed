import { ChevronLeft, ChevronRight, Loader2, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { cn } from '@/lib/cn'
import { inputClass } from '@/components/ui/Field'
import { ListCardSkeleton, Loading } from '@/components/ui/Skeleton'
import {
  activeFilters, ALL, filtersFromParams, KIND_LABEL, KINDS, NO_FILTERS, PAGE_SIZE, PAGE_SIZES, pageCount, pageList, paramsFromFilters, rangeText, SENTIMENTS, SORT_LABEL, SORTS,
  useInsights, type Filters, type InsightRow,
} from '@/lib/explorer'
import { useWide } from '@/lib/useWide'
import { ExportPainPoints } from './ExportPainPoints'

type Option = { id: string; label: string }

const SEARCH_DELAY_MS = 300
const selectClass = cn(inputClass, 'w-auto min-w-0')

function Severity({ value }: { value: number }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${value >= 4 ? 'bg-negative-tint text-negative' : 'bg-inner text-ink'}`}>
      {value}<span className="sr-only"> out of 5</span><span aria-hidden>/5</span>
    </span>
  )
}

const SENTIMENT_COLOR = { negative: 'text-negative', neutral: 'text-muted', positive: 'text-positive' } as const

function Meta({ row }: { row: InsightRow }) {
  return (
    <span className="text-xs text-muted">
      {KIND_LABEL[row.kind]} · <span className={SENTIMENT_COLOR[row.sentiment]}>{row.sentiment}</span>
    </span>
  )
}

/** The theme, and a link to its roadmap card when it has one. */
function Theme({ row, card }: { row: InsightRow; card?: string }) {
  if (!row.theme) return <span className="text-xs text-muted">No theme</span>
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className="inline-flex items-center gap-1.5 text-sm text-ink">
        <span className="size-2 shrink-0 rounded-full" style={{ background: row.color ?? undefined }} aria-hidden />{row.theme}
      </span>
      {card && <Link to={`/roadmap/board?card=${card}`} className="text-xs font-medium text-accent hover:underline" aria-label={`Open the roadmap card for ${row.theme}`}>Roadmap card</Link>}
    </span>
  )
}

function Quote({ row }: { row: InsightRow }) {
  return row.quote ? <blockquote className="mt-1 border-l-2 border-line pl-3 text-xs text-muted italic">“{row.quote}”</blockquote> : null
}

/** The source this was said in; opening it scrolls to the quote when its position is known. */
function Source({ row, onOpen }: { row: InsightRow; onOpen: (id: string, focus?: { start: number; end: number }) => void }) {
  if (!row.resource_id) return <span className="text-xs text-muted">No source</span>
  return (
    <button type="button" onClick={() => onOpen(row.resource_id!, row.start_offset != null && row.end_offset != null ? { start: row.start_offset, end: row.end_offset } : undefined)} className="text-left text-sm font-medium text-accent hover:underline" aria-label={`Open source ${row.resource_title}`}>
      {row.resource_title}
    </button>
  )
}

/** Every individual pain point in the campaign, with the customer's own words, filterable and searchable. */
export function PainPointExplorer({ campaignId, campaign = 'campaign', themes, segments, cards = {}, onOpenSource }: { campaignId: string; /** The campaign's name, for the downloaded file's name. */ campaign?: string; themes: Option[]; segments: Option[]; /** Theme id to the roadmap card to open for it. */ cards?: Record<string, string>; onOpenSource: (resourceId: string, focus?: { start: number; end: number }) => void }) {
  const wide = useWide()
  const [params, setParams] = useSearchParams()
  const filters = filtersFromParams(params)
  const [text, setText] = useState(filters.q)
  const { data, isLoading, isError, error, refetch, isFetching } = useInsights(campaignId, filters)

  const change = (patch: Partial<Filters>) => setParams(paramsFromFilters({ ...filters, page: 1, ...patch }), { replace: true })

  // Typing waits a moment before searching, so each letter does not ask the server.
  useEffect(() => {
    if (text.trim() === filters.q.trim()) return
    const id = setTimeout(() => setParams(paramsFromFilters({ ...filters, q: text, page: 1 }), { replace: true }), SEARCH_DELAY_MS)
    return () => clearTimeout(id)
  }, [text, filters, setParams])
  useEffect(() => setText(filters.q), [filters.q]) // the address changed under us (Back, or "Clear filters")

  const total = data?.total ?? 0
  const pages = pageCount(total, filters.size)
  const narrowed = activeFilters(filters)
  // Between a change and the new rows: a search still waiting for typing to pause, or the next page on its way.
  const updating = !isLoading && (text.trim() !== filters.q.trim() || isFetching)

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4" role="search" aria-label="Filter pain points">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input aria-label="Search pain points" placeholder="Search what customers said" value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} pl-10`} />
        </div>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Theme" className={selectClass} value={filters.theme} onChange={(e) => change({ theme: e.target.value })}>
            <option value="">All themes</option>
            {themes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <select aria-label="Customer segment" className={selectClass} value={filters.segment} onChange={(e) => change({ segment: e.target.value })}>
            <option value="">All segments</option>
            <option value="none">No segment</option>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <select aria-label="Severity" className={selectClass} value={filters.severity} onChange={(e) => change({ severity: Number(e.target.value) })}>
            <option value={1}>Any severity</option>
            <option value={3}>3 or more</option>
            <option value={4}>4 or more</option>
            <option value={5}>5 only</option>
          </select>
          <select aria-label="Kind" className={selectClass} value={filters.kind} onChange={(e) => change({ kind: e.target.value as Filters['kind'] })}>
            <option value="">Pain points and requests</option>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}s</option>)}
          </select>
          <select aria-label="Sentiment" className={selectClass} value={filters.sentiment} onChange={(e) => change({ sentiment: e.target.value as Filters['sentiment'] })}>
            <option value="">Any sentiment</option>
            {SENTIMENTS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
          </select>
          <select aria-label="Sort by" className={cn(selectClass, 'sm:ml-auto')} value={filters.sort} onChange={(e) => change({ sort: e.target.value as Filters['sort'] })}>
            {SORTS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </select>
          <ExportPainPoints campaignId={campaignId} campaign={campaign} filters={filters} total={data?.total ?? 0} />
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted" aria-live="polite">
        <span className="inline-flex items-center gap-2">
          {isLoading ? 'Loading…' : rangeText(total, filters.page, filters.size)}
          {updating && <span className="inline-flex items-center gap-1.5 font-medium text-accent"><Loader2 className="size-3.5 animate-spin" aria-hidden />Updating…</span>}
        </span>
        {narrowed > 0 && <button type="button" className="font-medium text-accent hover:underline" onClick={() => setParams(paramsFromFilters({ ...NO_FILTERS, size: filters.size }), { replace: true })}>Clear {narrowed === 1 ? 'the filter' : `${narrowed} filters`}</button>}
      </div>

      {isLoading ? (
        <Loading label="Loading pain points"><ListCardSkeleton rows={6} /></Loading>
      ) : isError ? (
        <Card className="py-10 text-center">
          <p role="alert" className="text-sm text-negative">{error.message}</p>
          <Button className="mt-4" onClick={() => refetch()}>Try again</Button>
        </Card>
      ) : total === 0 ? (
        <Card className="py-12 text-center text-sm text-muted">
          {narrowed > 0 ? 'No pain points match these filters.' : 'No pain points yet. They appear here once your sources have been analysed.'}
        </Card>
      ) : wide ? (
        <Card className={cn('overflow-x-auto p-0 transition-opacity', updating && 'opacity-50')} aria-busy={updating}>
          <table className="w-full min-w-[56rem] text-left text-sm">
            <caption className="sr-only">Pain points</caption>
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Pain point</th>
                <th scope="col" className="px-4 py-3 font-medium">Theme</th>
                <th scope="col" className="px-4 py-3 font-medium">Segment</th>
                <th scope="col" className="px-4 py-3 font-medium">Severity</th>
                <th scope="col" className="px-4 py-3 font-medium">Type</th>
                <th scope="col" className="px-4 py-3 font-medium">Source</th>
              </tr>
            </thead>
            <tbody>
              {data!.items.map((row) => (
                <tr key={row.id} className="border-b border-line align-top last:border-0">
                  <td className="max-w-md px-4 py-3"><p className="font-medium text-ink">{row.summary_text}</p><Quote row={row} /></td>
                  <td className="px-4 py-3"><Theme row={row} card={row.theme_id ? cards[row.theme_id] : undefined} /></td>
                  <td className="px-4 py-3 text-ink">{row.segment ?? <span className="text-muted">None</span>}</td>
                  <td className="px-4 py-3"><Severity value={row.severity} /></td>
                  <td className="px-4 py-3"><Meta row={row} /></td>
                  <td className="px-4 py-3"><Source row={row} onOpen={onOpenSource} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <ul className={cn('space-y-3 transition-opacity', updating && 'opacity-50')} aria-label="Pain points" aria-busy={updating}>
          {data!.items.map((row) => (
            <li key={row.id}>
              <Card className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3"><p className="font-medium text-ink">{row.summary_text}</p><Severity value={row.severity} /></div>
                <Quote row={row} />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Theme row={row} card={row.theme_id ? cards[row.theme_id] : undefined} /><Meta row={row} /></div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"><span>{row.segment ?? 'No segment'}</span><Source row={row} onOpen={onOpenSource} /></div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {total > PAGE_SIZE && (
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center sm:gap-6">
          {pages > 1 && (
            <nav className="flex items-center gap-1" aria-label="Pages">
              <Button variant="secondary" size="sm" aria-label="Previous page" disabled={filters.page <= 1} onClick={() => change({ page: filters.page - 1 })}><ChevronLeft className="size-4" aria-hidden /><span className="hidden sm:inline">Previous</span></Button>
              {pageList(filters.page, pages).map((n, i) =>
                n === 'gap' ? (
                  <span key={`gap-${i}`} className="w-6 text-center text-sm text-muted" aria-hidden>…</span>
                ) : (
                  <Button
                    key={n}
                    size="sm"
                    variant={n === filters.page ? 'primary' : 'ghost'}
                    className="min-w-8 px-2 tabular-nums"
                    aria-label={`Page ${n} of ${pages}`}
                    aria-current={n === filters.page ? 'page' : undefined}
                    onClick={() => n !== filters.page && change({ page: n })}
                  >
                    {n}
                  </Button>
                ),
              )}
              <Button variant="secondary" size="sm" aria-label="Next page" disabled={filters.page >= pages} onClick={() => change({ page: filters.page + 1 })}><span className="hidden sm:inline">Next</span><ChevronRight className="size-4" aria-hidden /></Button>
            </nav>
          )}
          <label className="flex items-center gap-2 text-sm text-muted">
            Show
            <select aria-label="Pain points per page" className={selectClass} value={filters.size} onChange={(e) => change({ size: Number(e.target.value) })}>
              {PAGE_SIZES.map((s) => <option key={s} value={s}>{s === ALL ? 'All' : `${s} per page`}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  )
}
