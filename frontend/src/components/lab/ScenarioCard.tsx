import { ArrowDown, ArrowUp, Minus, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardTitle } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { inputClass } from '@/components/ui/Field'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { formatValue } from '@/lib/charts'
import { impactChangeText, rankChangeText, scenarioBody, scenarioRows, useScenario, type ExtraRow, type Scenario } from '@/lib/scenario'
import { useSegments, useThemes } from '@/lib/vault'

type View = 'chart' | 'table'
/** Business impact is a score out of 100: whole numbers read better than 58.3. */
const whole = (n: number) => Math.round(n).toLocaleString()
let nextId = 0
const newRow = (): ExtraRow => ({ id: `extra-${nextId++}`, themeId: '', segmentId: '', count: '5', severity: '' })

function RankChange({ change }: { change: number }) {
  const Icon = change > 0 ? ArrowUp : change < 0 ? ArrowDown : Minus
  return <span className={change > 0 ? 'text-positive' : change < 0 ? 'text-negative' : 'text-muted'}><Icon className="mr-1 inline size-3.5" aria-hidden />{rankChangeText(change)}</span>
}

function Result({ result }: { result: Scenario }) {
  const [view, setView] = useState<View>('chart')
  const rows = scenarioRows(result)
  return (
    <div className="mt-6 space-y-4" aria-label="What-if result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">
          {result.top_before === result.top_after ? <>Top theme stays <strong>{result.top_after}</strong></> : <>Top theme moves from <strong>{result.top_before}</strong> to <strong>{result.top_after}</strong></>}
        </h3>
        <SegmentedControl<View> label="What-if: chart or table" value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} className="[&_button]:px-3 [&_button]:py-1 [&_button]:text-xs" />
      </div>

      <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted" aria-label="Assumptions">
        {result.assumptions.segment_weights.map((w) => <li key={w.segment}>{w.segment} counts {formatValue(w.from)} → {formatValue(w.to)}</li>)}
        {result.assumptions.extra_insights.map((e, i) => <li key={i}>{e.count} more {e.count === 1 ? 'pain point' : 'pain points'} about {e.theme}{e.segment ? ` from ${e.segment}` : ''}</li>)}
      </ul>

      {view === 'chart' ? (
        <div className="w-full" style={{ height: Math.max(180, rows.length * 56 + 48) }} role="img" aria-label="Business impact of each theme before and after your changes. The same numbers are in the table view.">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }} barCategoryGap={10}>
              <CartesianGrid stroke="var(--line)" horizontal={false} />
              <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--muted)' }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} />
              <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 11, fill: 'var(--ink)' }} tickLine={false} axisLine={false} />
              <Tooltip formatter={(v) => whole(Number(v))} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="before" name="Before" fill="var(--series-1)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              <Bar dataKey="after" name="After" fill="var(--series-2)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Business impact and rank of each theme before and after</caption>
            <thead>
              <tr className="text-left text-xs text-muted">
                {['Theme', 'Impact before', 'Impact after', 'Change', 'Rank before', 'Rank after', 'Rank'].map((h) => <th key={h} scope="col" className="px-2 py-1.5 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {result.themes.map((t) => (
                <tr key={t.theme_id} className="border-t border-line">
                  <th scope="row" className="px-2 py-1.5 text-left font-medium text-ink">{t.label}</th>
                  <td className="px-2 py-1.5 tabular-nums">{whole(t.before.business_impact)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{whole(t.after.business_impact)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{impactChangeText(t.impact_change)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{t.before.rank}</td>
                  <td className="px-2 py-1.5 tabular-nums">{t.after.rank}</td>
                  <td className="px-2 py-1.5"><RankChange change={t.rank_change} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result.narrative && <p className="text-sm text-ink">{result.narrative}</p>}
      <p className="text-xs text-muted">{result.note}</p>
    </div>
  )
}

/** What if customer segments counted differently, or customers raised a theme more often? Impact and rank before and after. */
export function ScenarioCard({ campaignId }: { campaignId: string }) {
  const segments = useSegments(campaignId)
  const themes = useThemes(campaignId)
  const run = useScenario(campaignId)
  const [weights, setWeights] = useState<Record<string, string>>({})
  const [extras, setExtras] = useState<ExtraRow[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const list = segments.data ?? []
  const body = scenarioBody(list, weights, extras)
  const patchExtra = (id: string, patch: Partial<ExtraRow>) => setExtras((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  async function ask() {
    if (!body) return setMessage('Change a segment weight or add some pain points first.')
    setMessage(null)
    try {
      await run.mutateAsync(body)
    } catch (e) {
      const text = e instanceof Error ? e.message : 'The what-if could not be run.'
      setMessage(text)
      toast.error(text)
    }
  }

  function reset() {
    setWeights({})
    setExtras([])
    setMessage(null)
    run.reset()
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>What if…</CardTitle>
          <p className="mt-0.5 text-xs text-muted">Change how much each customer group counts, or add pain points, and see how the ranking of themes would move. Nothing is saved.</p>
        </div>
        <Chip tone="warning">Estimate</Chip>
      </div>

      <section className="mt-4" aria-label="Segment weights">
        <h3 className="text-sm font-semibold text-ink">Customer weights</h3>
        {segments.isLoading ? <Skeleton className="mt-2 h-24 w-full" /> : list.length === 0 ? (
          <p className="mt-1 text-sm text-muted">This campaign has no customer segments. Add some in Settings to try different weights.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {list.map((s) => {
              const value = weights[s.id] ?? String(s.weight)
              const moved = Number(value) !== Number(s.weight)
              return (
                <li key={s.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[10rem_1fr_5rem]">
                  <span className="text-sm text-ink">{s.name} <span className="text-xs text-muted">now {formatValue(Number(s.weight))}</span>{moved && <span className="ml-1.5 text-xs font-medium text-accent">changed</span>}</span>
                  <input type="number" aria-label={`${s.name} weight`} min={0.5} max={20} step={0.5} value={value} onChange={(e) => setWeights({ ...weights, [s.id]: e.target.value })} className={`${inputClass} h-10 sm:order-3`} />
                  <input type="range" aria-label={`${s.name} weight slider`} min={0.5} max={20} step={0.5} value={Number(value) || 0.5} onChange={(e) => setWeights({ ...weights, [s.id]: e.target.value })} className="col-span-2 w-full accent-[var(--accent)] sm:col-span-1 sm:order-2" />
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="mt-5" aria-label="Added pain points">
        <h3 className="text-sm font-semibold text-ink">Hear more about a theme</h3>
        {extras.map((r) => (
          <div key={r.id} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_9rem_5rem_6rem_auto]">
            <select aria-label="Theme" className={`${inputClass} col-span-2 h-10 sm:col-span-1`} value={r.themeId} onChange={(e) => patchExtra(r.id, { themeId: e.target.value })}>
              <option value="">Choose a theme</option>
              {themes.data?.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <select aria-label="From segment" className={`${inputClass} h-10`} value={r.segmentId} onChange={(e) => patchExtra(r.id, { segmentId: e.target.value })}>
              <option value="">Any segment</option>
              {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input aria-label="How many" type="number" min={1} max={1000} className={`${inputClass} h-10`} value={r.count} onChange={(e) => patchExtra(r.id, { count: e.target.value })} />
            <select aria-label="Severity" className={`${inputClass} h-10`} value={r.severity} onChange={(e) => patchExtra(r.id, { severity: e.target.value })}>
              <option value="">Typical severity</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Severity {n}</option>)}
            </select>
            <button type="button" aria-label="Remove this row" onClick={() => setExtras((rows) => rows.filter((x) => x.id !== r.id))} className="grid size-10 place-items-center rounded-full text-muted hover:bg-inner hover:text-negative"><Trash2 className="size-4" aria-hidden /></button>
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" className="mt-2" disabled={extras.length >= 20 || (themes.data ?? []).length === 0} onClick={() => setExtras((rows) => [...rows, newRow()])}><Plus className="size-4" aria-hidden /> Add pain points</Button>
      </section>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button loading={run.isPending} onClick={ask}>Run what-if</Button>
        <Button variant="ghost" onClick={reset} disabled={!body && !run.data && extras.length === 0}>Reset</Button>
        {message && <p role="alert" className="text-sm text-negative">{message}</p>}
      </div>

      {run.data && <Result result={run.data} />}
    </Card>
  )
}
