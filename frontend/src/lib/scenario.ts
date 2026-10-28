import { useMutation, useQuery } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'

export type Forecast = components['schemas']['ForecastOut']
export type ForecastRequest = components['schemas']['ForecastRequest']
export type Scenario = components['schemas']['ScenarioOut']
export type ScenarioRequest = components['schemas']['ScenarioRequest']
export type ScenarioTheme = components['schemas']['ScenarioThemeOut']
export type ForecastChoice = components['schemas']['ForecastChoiceOut']

export type Metric = 'insights' | 'impact'
export const METRIC_LABEL: Record<Metric, string> = { insights: 'New pain points per week', impact: 'Weighted pain points per week' }
export const HORIZONS = [2, 4, 8] as const
/** The usual choices, plus a length asked for in words (6 weeks) so the menu can show it. */
export const horizonChoices = (current: number): number[] => [...new Set<number>([...HORIZONS, current])].sort((a, b) => a - b)

/** The forecast is asked for again only when one of these changes. The model-written narrative is part of the answer. */
export function useForecast(campaignId: string | null | undefined, params: { metric: Metric; themeId: string; segmentId: string; horizon: number; narrative?: boolean; resourceIds?: string[] }) {
  return useQuery({
    queryKey: ['forecast', campaignId, params],
    enabled: !!campaignId,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/forecast', {
        params: { path: { campaign_id: campaignId! } },
        body: { metric: params.metric, theme_id: params.themeId || null, segment_id: params.segmentId || null, horizon_weeks: params.horizon, narrative: params.narrative ?? true, resource_ids: params.resourceIds ?? [] },
      })),
  })
}

/** A forecast described in words, understood as the settings the usual controls take. Nothing is forecast yet. */
export function useInterpretForecast(campaignId: string) {
  return useMutation({
    mutationFn: (prompt: string) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/forecast/interpret', { params: { path: { campaign_id: campaignId } }, body: { prompt } })),
  })
}

export function useScenario(campaignId: string) {
  return useMutation({
    mutationFn: (body: ScenarioRequest) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/scenario', { params: { path: { campaign_id: campaignId } }, body })),
  })
}

export type Row = { week: string; label: string; actual?: number; partial?: boolean; forecast?: number; range?: [number, number] }

const shortWeek = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/**
 * One row per week for the chart: what happened (the current, partly filled week is flagged) then the forecast. The
 * forecast line starts from the last complete week so it joins the history instead of floating beside it.
 */
export function forecastRows(f: Forecast): Row[] {
  const rows: Row[] = f.series.map((p) => ({ week: p.week, label: shortWeek(p.week), actual: p.value, partial: p.partial }))
  if (!f.forecast?.length) return rows
  const lastComplete = [...rows].reverse().find((r) => !r.partial)
  if (lastComplete) lastComplete.forecast = lastComplete.actual
  for (const p of f.forecast) {
    const existing = rows.find((r) => r.week === p.week) // the first forecast week can be the partial current week
    const row = existing ?? { week: p.week, label: shortWeek(p.week) }
    row.forecast = p.value
    row.range = [p.lower, p.upper]
    if (!existing) rows.push(row)
  }
  return rows.sort((a, b) => a.week.localeCompare(b.week))
}

/** "Rising by about 1.5 pain points a week", or why there is no trend. */
export function trendText(f: Forecast): string | null {
  if (!f.trend || f.weekly_change == null) return null
  const unit = f.metric === 'impact' ? 'impact points' : 'pain points'
  if (f.trend === 'flat') return `Flat: about the same number of ${unit} each week`
  const amount = Math.abs(f.weekly_change).toLocaleString(undefined, { maximumFractionDigits: 1 })
  return `${f.trend === 'rising' ? 'Rising' : 'Falling'} by about ${amount} ${unit} a week`
}

/** What a forecast is of, in a line: "Weighted pain points per week about Exports, from Enterprise, 4 weeks ahead". */
export function forecastTitle(metric: Metric, weeks: number, theme?: string | null, segment?: string | null): string {
  const scope = [theme ? 'about ' + theme : null, segment ? 'from ' + segment : null].filter(Boolean).join(', ')
  return METRIC_LABEL[metric] + (scope ? ' ' + scope : '') + ', ' + weeks + ' weeks ahead'
}

export type TableRow = string[]

/** The same forecast as table cells: week, what happened, forecast, and the range. */
export function forecastTable(rows: Row[]): { head: string[]; body: TableRow[] } {
  const n = (v: number | undefined) => (v === undefined ? '' : v.toLocaleString(undefined, { maximumFractionDigits: 1 }))
  return {
    head: ['Week of', 'Actual', 'Forecast', '80% range'],
    body: rows.map((r) => [r.label + (r.partial ? ' (so far)' : ''), n(r.actual), r.range ? n(r.forecast) : '', r.range ? `${n(r.range[0])} to ${n(r.range[1])}` : '']),
  }
}

// ---------------------------------------------------------------- what-if

export type ExtraRow = { id: string; themeId: string; segmentId: string; count: string; severity: string }

type SegmentWeight = { id: string; weight: number }

/**
 * The request for a what-if: only segments whose weight was moved, and only complete "add insights" rows. Null when
 * there is nothing to ask (the server refuses an empty what-if).
 */
export function scenarioBody(segments: SegmentWeight[], weights: Record<string, string>, extras: ExtraRow[]): ScenarioRequest | null {
  const segment_weights: Record<string, number> = {}
  for (const s of segments) {
    const value = Number(weights[s.id])
    if (weights[s.id] !== undefined && Number.isFinite(value) && value >= 0.1 && value <= 20 && Math.abs(value - Number(s.weight)) > 1e-9) segment_weights[s.id] = Math.round(value * 10) / 10
  }
  const extra_insights = extras.flatMap((e) => {
    const count = Number(e.count)
    if (!e.themeId || !Number.isInteger(count) || count < 1 || count > 1000) return []
    const severity = e.severity ? Number(e.severity) : null
    return [{ theme_id: e.themeId, segment_id: e.segmentId || null, count, severity: severity && severity >= 1 && severity <= 5 ? severity : null }]
  })
  if (Object.keys(segment_weights).length === 0 && extra_insights.length === 0) return null
  return { segment_weights, extra_insights, narrative: true }
}

export function rankChangeText(change: number): string {
  if (change === 0) return 'no change'
  const places = Math.abs(change)
  return `${change > 0 ? 'up' : 'down'} ${places} ${places === 1 ? 'place' : 'places'}`
}

export function impactChangeText(change: number): string {
  if (Math.abs(change) < 0.05) return 'no change'
  return `${change > 0 ? '+' : '−'}${Math.abs(change).toLocaleString(undefined, { maximumFractionDigits: 1 })}`
}

/** Themes as rows for the before-and-after bars, highest "after" first. */
export function scenarioRows(s: Scenario): { label: string; before: number; after: number }[] {
  return s.themes.map((t) => ({ label: t.label, before: t.before.business_impact, after: t.after.business_impact })).sort((a, b) => b.after - a.after)
}
