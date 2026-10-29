import { Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, CardTitle } from '@/components/ui/Card'
import { colorsFor } from '@/lib/charts'
import type { Overview } from '@/lib/onboarding'

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** New pain points and requests per week over the last two months. */
export function WeeklyTrend({ weekly }: { weekly: Overview['weekly'] }) {
  const total = weekly.reduce((n, w) => n + w.insights, 0)
  const rows = weekly.map((w) => ({ label: day(w.week), insights: w.insights }))
  return (
    <Card className="h-full">
      <CardTitle>New pain points per week</CardTitle>
      <p className="mt-0.5 text-xs text-muted">{total ? 'The last 8 weeks. The latest week is still filling up.' : 'Nothing found in the last 8 weeks.'}</p>
      <div className="mt-4 h-52 w-full" role="img" aria-label={`New pain points per week: ${rows.map((r) => `${r.label} ${r.insights}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} interval="preserveStartEnd" />
            <YAxis tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={false} allowDecimals={false} />
            <Tooltip formatter={(v) => [v, 'Pain points']} labelFormatter={(l) => `Week of ${l}`} />
            <Line dataKey="insights" stroke="var(--series-1)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

/** Which customer groups the pain points come from, as a donut with a legend (every slice is named with its count). */
export function SegmentShare({ shares }: { shares: Overview['segment_shares'] }) {
  const total = shares.reduce((n, s) => n + s.insights, 0)
  const colors = colorsFor(shares.map((s) => s.name))
  return (
    <Card className="h-full">
      <CardTitle>Who is saying it</CardTitle>
      <p className="mt-0.5 text-xs text-muted">{total ? 'Pain points by customer segment. They are grouped into themes under Roadmap.' : 'No pain points yet.'}</p>
      {total > 0 && (
        <>
          <div className="mt-3 h-36 w-full" role="img" aria-label={`Share by segment: ${shares.map((s) => `${s.name} ${s.insights}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={shares} dataKey="insights" nameKey="name" innerRadius="58%" outerRadius="90%" paddingAngle={2} stroke="var(--card)" isAnimationActive={false}>
                  {shares.map((s, i) => <Cell key={s.name} fill={colors[i]} />)}
                </Pie>
                <Tooltip formatter={(v, n) => [v, n]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-3 space-y-1.5">
            {shares.map((s, i) => (
              <li key={s.name} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 text-ink"><span className="size-2.5 rounded-full" style={{ background: colors[i] }} aria-hidden />{s.name}</span>
                <span className="tabular-nums text-muted"><span className="font-medium text-ink">{s.insights}</span> · {Math.round((s.insights / total) * 100)}%</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}
