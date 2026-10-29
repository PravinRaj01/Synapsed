import { ImpactHelp } from '@/components/ui/ScoringHelp'
import { Loading, RowsSkeleton } from '@/components/ui/Skeleton'
import { confidenceText, scaleText, severityBars, topContributorText } from '@/lib/breakdown'
import { colorsFor, formatValue } from '@/lib/charts'
import { useThemeBreakdown } from '@/lib/vault'

function Meter({ label, value, of, note }: { label: string; value: number; of: number; note: string }) {
  return (
    <li>
      <div className="flex items-baseline justify-between gap-2 text-xs"><span className="text-ink">{label}</span><span className="text-muted tabular-nums">{formatValue(value)} of {of}</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-line" role="img" aria-label={`${label}: ${formatValue(value)} of ${of}`}><div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (value / of) * 100)}%` }} /></div>
      <p className="mt-0.5 text-[11px] text-muted">{note}</p>
    </li>
  )
}

/**
 * Why a theme ranks where it does, from the real numbers behind it: who adds to its score, how severe the pain points
 * are, where they came from and how sure the roadmap card can be. Everything shown adds up to the stored score.
 */
export function WhyItRanks({ themeId, onOpenSource }: { themeId: string; onOpenSource?: (id: string) => void }) {
  const { data: b, isLoading, isError, error } = useThemeBreakdown(themeId)
  if (isLoading) return <Loading label="Working out why it ranks here"><RowsSkeleton rows={2} /></Loading>
  if (isError) return <p role="alert" className="text-sm text-negative">{error.message}</p>
  if (!b) return null
  const colors = colorsFor(b.segments.map((s) => s.name))
  const bars = severityBars(b)
  const tallest = Math.max(1, ...bars.map((x) => x.count))
  const c = b.confidence
  return (
    <section aria-label={`Why ${b.label} ranks here`} className="rounded-card border border-line bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Why it ranks here</h3>
        <ImpactHelp />
      </div>

      <div className="mt-3 grid gap-5 lg:grid-cols-2">
        <div className="space-y-3">
          <h4 className="text-xs font-medium text-muted">Who adds to its score</h4>
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-inner" role="img" aria-label={b.segments.map((s) => `${s.name} ${Math.round(s.share * 100)}%`).join(', ')}>
            {b.segments.filter((s) => s.points > 0).map((s, i) => <div key={s.name} className="h-full" style={{ width: `${s.share * 100}%`, background: colors[i] }} title={`${s.name}: ${Math.round(s.share * 100)}%`} />)}
          </div>
          <ul className="space-y-1.5">
            {b.segments.map((s, i) => (
              <li key={s.name} className="flex items-center justify-between gap-2 text-sm">
                <span className="flex min-w-0 items-center gap-2 text-ink"><span className="size-2.5 shrink-0 rounded-full" style={{ background: colors[i] }} aria-hidden /><span className="truncate">{s.name}</span><span className="text-xs text-muted">counts {formatValue(s.weight)}×</span></span>
                <span className="shrink-0 text-xs text-muted tabular-nums">{s.insights} {s.insights === 1 ? 'pain point' : 'pain points'} · <span className="font-medium text-ink">{Math.round(s.share * 100)}%</span></span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink">{topContributorText(b)}</p>
          <p className="text-xs text-muted">{scaleText(b)}</p>
        </div>

        <div className="space-y-5">
          <div>
            <h4 className="text-xs font-medium text-muted">How severe the pain points are</h4>
            <ol className="mt-2 flex h-20 items-end gap-2" aria-label="Pain points by severity">
              {bars.map((x) => (
                <li key={x.level} className="flex h-full flex-1 flex-col items-center justify-end gap-1 text-[11px] text-muted">
                  <span className="tabular-nums text-ink">{x.count}</span>
                  <span className="w-full rounded-t bg-accent" style={{ height: `${(x.count / tallest) * 100}%`, minHeight: x.count ? 4 : 0 }} role="img" aria-label={`Severity ${x.level}: ${x.count}`} />
                  <span>{x.level}</span>
                </li>
              ))}
            </ol>
            <p className="mt-1 text-[11px] text-muted">1 is a minor annoyance, 5 blocks their work or risks losing them.</p>
          </div>
          <div>
            <h4 className="text-xs font-medium text-muted">Where it came from</h4>
            <ul className="mt-1.5 space-y-1">
              {b.sources.map((s) => (
                <li key={s.resource_id} className="flex items-center justify-between gap-2 text-sm">
                  {onOpenSource ? <button type="button" onClick={() => onOpenSource(s.resource_id)} className="min-w-0 truncate text-left text-accent hover:underline">{s.title}</button> : <span className="truncate text-ink">{s.title}</span>}
                  <span className="shrink-0 text-xs text-muted tabular-nums">{s.insights}</span>
                </li>
              ))}
              {b.source_count > b.sources.length && <li className="text-xs text-muted">and {b.source_count - b.sources.length} more {b.source_count - b.sources.length === 1 ? 'source' : 'sources'}</li>}
            </ul>
          </div>
        </div>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <h4 className="text-xs font-medium text-muted">How sure its roadmap card can be</h4>
        <ul className="mt-2 grid gap-3 sm:grid-cols-3">
          <Meter label="Sources" value={c.sources_points} of={4} note={`${c.sources} different ${c.sources === 1 ? 'source' : 'sources'} raised it (5 is the most that counts)`} />
          <Meter label="Mentions" value={c.mentions_points} of={3} note={`${c.mentions} ${c.mentions === 1 ? 'mention' : 'mentions'} (10 is the most that counts)`} />
          <Meter label="Agreement" value={c.agreement_points} of={3} note={c.cohesion === null ? 'not measured yet' : `the quotes are ${Math.round(c.cohesion * 100)}% alike`} />
        </ul>
        <p className="mt-2 text-xs text-muted">{confidenceText(b)}</p>
      </div>
    </section>
  )
}
