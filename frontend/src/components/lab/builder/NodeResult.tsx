import { Check, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react'
import { Line, LineChart, ResponsiveContainer } from 'recharts'
import { ChartView } from '@/components/insights/ChartView'
import { Chip, type Tone } from '@/components/ui/Chip'
import { formatValue } from '@/lib/charts'
import { horizonLabel } from '@/lib/board'
import { forecastRows, impactChangeText, rankChangeText, trendText } from '@/lib/scenario'
import type { NodeState, Status } from '@/lib/workflow/execute'

export const STATUS_TEXT: Record<Status, string> = { idle: 'Not run', queued: 'Waiting', running: 'Working', done: 'Done', skipped: 'Skipped', error: 'Failed' }
const TONE: Record<Status, Tone> = { idle: 'neutral', queued: 'neutral', running: 'accent', done: 'positive', skipped: 'warning', error: 'negative' }
const ICON = { idle: Circle, queued: Circle, running: Loader2, done: Check, skipped: MinusCircle, error: XCircle }

/** A node's state in a word and an icon (never colour alone). Nothing for a node that has not been touched. */
export function StatusChip({ status }: { status: Status }) {
  if (status === 'idle') return null
  const Icon = ICON[status]
  return (
    <Chip tone={TONE[status]} className="shrink-0">
      <Icon className={`size-3 ${status === 'running' ? 'animate-spin' : ''}`} aria-hidden />
      {STATUS_TEXT[status]}
    </Chip>
  )
}

/** The result a finished node carries, drawn small enough to sit inside the node. */
export function NodeResultView({ state }: { state: NodeState }) {
  const r = state.result
  if (!r) return null
  switch (r.kind) {
    case 'slice':
      return r.note ? <p className="text-xs text-muted">{r.note}</p> : null
    case 'analysis':
      return r.summary ? (
        <p className="text-xs text-muted">
          {r.summary.analysed} analysed, {r.summary.insights} pain points, {r.summary.new_themes} new {r.summary.new_themes === 1 ? 'theme' : 'themes'}
          {r.summary.failed > 0 && <span className="text-negative">, {r.summary.failed} failed</span>}
        </p>
      ) : null
    case 'chart':
      return r.result ? <div className="nodrag nowheel -mx-1 mt-1"><ChartView spec={r.spec} result={r.result} height={170} /></div> : <p className="text-xs text-muted">No pain points match this slice.</p>
    case 'themes': {
      const caption = { impact: 'Impact score, out of 100', mentions: 'Mentions: pain points in the theme', weighted: 'Weighted pain points: severity x segment weight' }[r.unit]
      if (r.rows.length === 0) return <p className="text-xs text-muted">No themes yet for this slice.</p>
      const top = Math.max(...r.rows.map((x) => x.value))
      return (
        <ol className="space-y-1" aria-label="Ranked themes">
          {r.rows.slice(0, 6).map((row, i) => (
            <li key={row.label} className="text-xs">
              <div className="flex items-baseline justify-between gap-2"><span className="truncate text-ink">{i + 1}. {row.label}</span><span className="text-muted tabular-nums">{formatValue(row.value)}{row.mentions !== undefined && r.unit === 'impact' ? ` · ${row.mentions} ${row.mentions === 1 ? 'mention' : 'mentions'}` : ''}</span></div>
              <div className="mt-0.5 h-1.5 rounded-full bg-inner"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, (row.value / top) * 100)}%` }} /></div>
            </li>
          ))}
          {r.rows.length > 6 && <li className="text-xs text-muted">and {r.rows.length - 6} more</li>}
          <li className="pt-0.5 text-[11px] text-muted">{caption}</li>
        </ol>
      )
    }
    case 'roadmap':
      return r.items.length === 0 ? (
        <p className="text-xs text-muted">No roadmap items match.</p>
      ) : (
        <ul className="space-y-1" aria-label="Roadmap items">
          {r.items.slice(0, 5).map((item) => (
            <li key={item.id} className="flex items-start gap-2 text-xs"><Chip className="shrink-0">{horizonLabel(item.horizon)}</Chip><span className="min-w-0 text-ink">{item.title}</span></li>
          ))}
          {r.items.length > 5 && <li className="text-xs text-muted">and {r.items.length - 5} more</li>}
        </ul>
      )
    case 'forecast': {
      const rows = forecastRows(r.forecast)
      return (
        <div className="space-y-1">
          <p className="text-xs font-medium text-ink">{trendText(r.forecast) ?? r.forecast.note}</p>
          {rows.length > 1 && (
            <div className="nodrag h-16" role="img" aria-label="Weekly trend with the forecast">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                  <Line dataKey="actual" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                  <Line dataKey="forecast" stroke="var(--series-2)" strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="text-xs text-muted">An estimate{r.scope ? `, from ${r.scope.length} chosen ${r.scope.length === 1 ? 'source' : 'sources'}` : ''}.</p>
        </div>
      )
    }
    case 'whatif': {
      const s = r.scenario
      const moved = s.themes.filter((t) => t.rank_change !== 0 || Math.abs(t.impact_change) >= 0.05).slice(0, 3)
      return (
        <div className="space-y-1 text-xs">
          <p className="font-medium text-ink">{s.top_before === s.top_after ? <>Top theme stays {s.top_after}</> : <>Top theme moves from {s.top_before} to {s.top_after}</>}</p>
          {moved.map((t) => <p key={t.theme_id} className="text-muted">{t.label}: {impactChangeText(t.impact_change)}, {rankChangeText(t.rank_change)}</p>)}
        </div>
      )
    }
  }
}

/** True for results that need room (a chart, a ranked list), so the node is drawn wider. */
export const isRich = (state: NodeState | undefined) => !!state?.result && ['chart', 'themes', 'roadmap', 'forecast', 'whatif'].includes(state.result.kind)
