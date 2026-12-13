import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { NO_FILTERS, type InsightRow } from './explorer'
import { EXPORT_BATCH, fetchAllInsights, painPointsCsv } from './painPointExport'

const row = (n: number, patch: Partial<InsightRow> = {}): InsightRow => ({
  id: `i${n}`, summary_text: `Summary ${n}`, quote: `quote ${n}`, resource_id: 'r1', resource_title: 'Interview 1', start_offset: 0, end_offset: 5,
  theme_id: 't1', theme: 'Bin smell', color: '#000000', segment_id: 's1', segment: 'Households', use_case: null, severity: 4,
  sentiment: 'negative', kind: 'pain_point', created_at: '2026-11-02T10:00:00Z', ...patch,
} as InsightRow)

beforeEach(() => http.GET.mockReset())

describe('fetching every matching pain point', () => {
  it('asks in batches with the same filters until the total is reached', async () => {
    const all = Array.from({ length: EXPORT_BATCH + 30 }, (_, i) => row(i))
    http.GET.mockImplementation(async (_path: string, options?: { params: { query: { offset: number; limit: number } } }) => {
      if (!options) return { data: undefined }
      const { offset, limit } = options.params.query
      return { data: { total: all.length, limit, offset, items: all.slice(offset, offset + limit) } }
    })
    const rows = await fetchAllInsights('c1', { ...NO_FILTERS, severity: 4, q: ' smell ', sort: 'newest', page: 3 })
    expect(rows).toHaveLength(EXPORT_BATCH + 30)
    expect(http.GET).toHaveBeenCalledTimes(2)
    const [first, second] = http.GET.mock.calls.map(([, o]) => o.params.query)
    expect(first).toMatchObject({ severity_min: 4, q: 'smell', sort: 'newest', limit: EXPORT_BATCH, offset: 0 }) // the page on screen does not matter
    expect(second).toMatchObject({ offset: EXPORT_BATCH })
  })

  it('stops on a short batch even if the total moved, and passes errors on', async () => {
    http.GET.mockResolvedValueOnce({ data: { total: 999, limit: EXPORT_BATCH, offset: 0, items: [row(1)] } })
    expect(await fetchAllInsights('c1', NO_FILTERS)).toHaveLength(1)
    http.GET.mockResolvedValueOnce({ error: { detail: 'The server is waking up' } })
    await expect(fetchAllInsights('c1', NO_FILTERS)).rejects.toThrow('The server is waking up')
  })
})

describe('the pain points CSV', () => {
  it('has one row per pain point with the customer words, and blanks for what is missing', () => {
    const csv = painPointsCsv([row(1), row(2, { quote: null, theme: null, segment: null, kind: 'feature_request', use_case: 'Weekends' })])
    const lines = csv.trimEnd().split('\r\n')
    expect(lines[0]).toBe('Pain point,Quote,Theme,Segment,Severity,Type,Sentiment,Use case,Source,Date')
    expect(lines[1]).toBe('Summary 1,quote 1,Bin smell,Households,4,Pain point,negative,,Interview 1,2026-11-02')
    expect(lines[2]).toBe('Summary 2,,,,4,Feature request,negative,Weekends,Interview 1,2026-11-02')
  })

  it('quotes commas and neutralises words that start like a formula', () => {
    const csv = painPointsCsv([row(1, { summary_text: '=HYPERLINK("x")', quote: 'late, again' })])
    expect(csv.split('\r\n')[1]).toBe(`"'=HYPERLINK(""x"")","late, again",Bin smell,Households,4,Pain point,negative,,Interview 1,2026-11-02`)
  })
})
