import { api, unwrap } from '@/lib/api'
import { KIND_LABEL, type Filters, type InsightRow } from '@/lib/explorer'
import { csvCell } from '@/lib/report'

/** Rows asked for per request while exporting (the server's page limit is at least this). */
export const EXPORT_BATCH = 100

/**
 * Every pain point that matches the filters, search and sort, not just the page on screen: asked for in batches
 * until the server's total is reached (or a batch comes back short).
 */
export async function fetchAllInsights(campaignId: string, f: Filters): Promise<InsightRow[]> {
  const rows: InsightRow[] = []
  for (;;) {
    const page = await unwrap(
      api.GET('/api/v1/campaigns/{campaign_id}/insights', {
        params: {
          path: { campaign_id: campaignId },
          query: {
            theme_id: f.theme || undefined,
            segment_id: f.segment || undefined,
            severity_min: f.severity,
            kind: f.kind || undefined,
            sentiment: f.sentiment || undefined,
            q: f.q.trim() || undefined,
            sort: f.sort,
            limit: EXPORT_BATCH,
            offset: rows.length,
          },
        },
      }),
    )
    rows.push(...page.items)
    if (page.items.length < EXPORT_BATCH || rows.length >= page.total) return rows
  }
}

/** One row per pain point, with the customer's own words. Cells that start like a formula are neutralised. */
export function painPointsCsv(rows: InsightRow[]): string {
  const header = ['Pain point', 'Quote', 'Theme', 'Segment', 'Severity', 'Type', 'Sentiment', 'Use case', 'Source', 'Date']
  const body = rows.map((r) => [
    r.summary_text, r.quote, r.theme, r.segment, r.severity, KIND_LABEL[r.kind], r.sentiment, r.use_case, r.resource_title, r.created_at.slice(0, 10),
  ])
  return [header, ...body].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
