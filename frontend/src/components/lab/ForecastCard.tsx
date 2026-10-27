import { useMemo, useState } from 'react'
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/Button'
import { AskForecast } from './AskForecast'
import { Card, CardTitle } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { inputClass } from '@/components/ui/Field'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { formatValue } from '@/lib/charts'
import { forecastRows, forecastTable, horizonChoices, METRIC_LABEL, trendText, useForecast, type Metric, type Row } from '@/lib/scenario'
import { useSegments, useThemes } from '@/lib/vault'

type View = 'chart' | 'table'

/** An actual point is solid; the week still filling up is hollow, because it will keep growing. */
function ActualDot({ cx, cy, payload }: { cx?: number; cy?: number; payload?: Row }) {
  if (cx === undefined || cy === undefined || payload?.actual === undefined) return <g />
  return <circle cx={cx} cy={cy} r={4} fill={payload.partial ? 'var(--card)' : 'var(--series-1)'} stroke="var(--series-1)" strokeWidth={2} />
}

function Tip({ active, payload }: { active?: boolean; payload?: { payload: Row }[] }) {
  const row = payload?.[0]?.payload
  if (!active || !row) return null
  return (
    <div className="rounded-inner border border-line bg-card px-3 py-2 text-xs shadow-card">
      <p className="font-medium text-ink">Week of {row.label}{row.partial ? ' (so far)' : ''}</p>
      {row.actual !== undefined && <p className="text-muted">Actual {formatValue(row.actual)}</p>}
      {row.range && <p className="text-muted">Forecast {formatValue(row.forecast ?? 0)} (range {formatValue(row.range[0])} to {formatValue(row.range[1])})</p>}
    </div>
  )
}

/** The weekly history of pain points (or business impact) and a short forecast with its range, always labelled an estimate. */
export function ForecastCard({ campaignId }: { campaignId: string }) {
  const themes = useThemes(campaignId)
  const segments = useSegments(campaignId)
  const [metric, setMetric] = useState<Metric>('insights')
  const [themeId, setThemeId] = useState('')
  const [segmentId, setSegmentId] = useState('')
  const [horizon, setHorizon] = useState<number>(4)
  const [view, setView] = useState<View>('chart')
  const forecast = useForecast(campaignId, { metric, themeId, segmentId, horizon })
  const f = forecast.data
  const rows = useMemo(() => (f ? forecastRows(f) : []), [f])
  const table = useMemo(() => forecastTable(rows), [rows])
  const trend = f ? trendText(f) : null

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Forecast</CardTitle>
          <p className="mt-0.5 text-xs text-muted">{METRIC_LABEL[metric]}, from the weeks so far.</p>
        </div>
        <div className="flex items-center gap-2">
          <Chip tone="warning">Estimate</Chip>
          <SegmentedControl<View> label="Forecast: chart or table" value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} className="[&_button]:px-3 [&_button]:py-1 [&_button]:text-xs" />
        </div>
      </div>

      <div className="mt-4">
        <AskForecast
          campaignId={campaignId}
          onChoice={(c) => {
            setMetric(c.metric)
            setThemeId(c.theme_id ?? '')
            setSegmentId(c.segment_id ?? '')
            setHorizon(c.horizon_weeks)
          }}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-xs font-medium text-muted">Measure
          <select className={`${inputClass} mt-1 h-10`} value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
            <option value="insights">{METRIC_LABEL.insights}</option>
            <option value="impact">{METRIC_LABEL.impact}</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">Theme
          <select className={`${inputClass} mt-1 h-10`} value={themeId} onChange={(e) => setThemeId(e.target.value)}>
            <option value="">All themes</option>
            {themes.data?.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">Customer segment
          <select className={`${inputClass} mt-1 h-10`} value={segmentId} onChange={(e) => setSegmentId(e.target.value)}>
            <option value="">All segments</option>
            {segments.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">Look ahead
          <select className={`${inputClass} mt-1 h-10`} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
            {horizonChoices(horizon).map((h) => <option key={h} value={h}>{h} weeks</option>)}
          </select>
        </label>
      </div>

      <div className="mt-4">
        {forecast.isLoading ? (
          <div role="status" aria-label="Loading the forecast"><Skeleton className="h-64 w-full" /></div>
        ) : forecast.isError ? (
          <div className="py-8 text-center">
            <p role="alert" className="text-sm text-negative">{forecast.error.message}</p>
            <Button className="mt-3" size="sm" onClick={() => forecast.refetch()}>Try again</Button>
          </div>
        ) : f && rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">There are no pain points for this selection yet, so there is nothing to chart.</p>
        ) : f && view === 'chart' ? (
          <div className="h-72 w-full" role="img" aria-label={`${METRIC_LABEL[metric]} by week with a forecast. ${trend ?? f.note} The same numbers are in the table view.`}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip content={<Tip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {f.forecast && <Area dataKey="range" name="80% range" stroke="none" fill="var(--series-2)" fillOpacity={0.18} isAnimationActive={false} legendType="square" />}
                <Line dataKey="actual" name="Actual" stroke="var(--series-1)" strokeWidth={2} dot={<ActualDot />} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls />
                {f.forecast && <Line dataKey="forecast" name="Forecast" stroke="var(--series-2)" strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3 }} isAnimationActive={false} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : f ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{METRIC_LABEL[metric]} by week, with the forecast</caption>
              <thead><tr className="text-left text-xs text-muted">{table.head.map((h) => <th key={h} scope="col" className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody>{table.body.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, k) => <td key={k} className="px-2 py-1.5 text-ink tabular-nums">{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : null}
      </div>

      {f && (
        <div className="mt-4 space-y-2 text-sm">
          {trend && <p className="font-medium text-ink">{trend}</p>}
          {f.narrative && <p className="text-ink">{f.narrative}</p>}
          <p className="text-xs text-muted">{f.note}{f.forecast ? ` Method: ${f.method}, using ${f.weeks_used} complete weeks.` : ''}</p>
        </div>
      )}
    </Card>
  )
}
