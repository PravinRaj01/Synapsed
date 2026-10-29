import { axisLabel, type ChartResult, type ChartSpec, type OpportunityMatrix } from './charts'
import type { Doc, Page } from './dashboard'
import type { DashboardPayload, SharedDashboard } from './shares'

type Results = Record<string, { data?: ChartResult } | undefined>

/** What the server needs to make a dashboard link: the dashboard, and each chart's spec as it is shown (page and click filters folded in). */
export function dashboardPayload(doc: Doc, effective: Record<string, ChartSpec | null>): DashboardPayload {
  const specs: DashboardPayload['specs'] = {}
  for (const tile of doc.tiles) if (tile.kind === 'chart') specs[tile.id] = effective[tile.id] ?? null
  return { doc: doc as unknown as Record<string, unknown>, specs }
}

/** The dashboard as the shared page draws it, built from what is on screen: used to make the PDF without a request. */
export function snapshotFrom(input: { campaign: string; doc: Doc; effective: Record<string, ChartSpec | null>; results: Results; matrix: OpportunityMatrix | undefined }): SharedDashboard {
  const tiles: SharedDashboard['tiles'] = []
  let leftOut = 0
  for (const tile of input.doc.tiles) {
    const shown = { id: tile.id, title: tile.title ?? null, prompt: tile.prompt ?? null, layout: tile.layout }
    if (tile.kind === 'forecast') leftOut += 1
    else if (tile.kind === 'matrix') tiles.push({ ...shown, kind: 'matrix', matrix: input.matrix ?? { impact_line: 0, frequency_line: 0, points: [], quadrants: [] } })
    else {
      const spec = input.effective[tile.id] ?? null
      tiles.push({ ...shown, kind: 'chart', spec, result: spec ? input.results[tile.id]?.data ?? null : null })
    }
  }
  return { campaign: input.campaign, generated_at: new Date().toISOString(), page: input.doc.page as SharedDashboard['page'], tiles, left_out: leftOut }
}

/** The filters that apply to the whole page, in words ("segment Enterprise, from 2026-10-01"), or null when there are none. */
export function describePage(page: Page): string | null {
  const parts = [
    ...(page.filters ?? []).map((f) => `${axisLabel(f.field).toLowerCase()} ${f.values.join(' or ')}`),
    page.since ? `from ${page.since}` : null,
    page.until ? `to ${page.until}` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}
