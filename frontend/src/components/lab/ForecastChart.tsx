import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatValue } from '@/lib/charts'
import { METRIC_LABEL, trendText, type Forecast, type Row } from '@/lib/scenario'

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

/** The weekly history and the forecast with its range, drawn to fill the box it is in (give that box a height). */
export function ForecastChart({ forecast, rows }: { forecast: Forecast; rows: Row[] }) {
  const trend = trendText(forecast)
  return (
    <div className="h-full w-full" role="img" aria-label={`${METRIC_LABEL[forecast.metric]} by week with a forecast. ${trend ?? forecast.note} The same numbers are in the table view.`}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} />
          <YAxis tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip content={<Tip />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {forecast.forecast && <Area dataKey="range" name="80% range" stroke="none" fill="var(--series-2)" fillOpacity={0.18} isAnimationActive={false} legendType="square" />}
          <Line dataKey="actual" name="Actual" stroke="var(--series-1)" strokeWidth={2} dot={<ActualDot />} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls />
          {forecast.forecast && <Line dataKey="forecast" name="Forecast" stroke="var(--series-2)" strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3 }} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
