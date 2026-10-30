import { InnerCard } from '@/components/ui/Card'
import { usePersonas } from '@/lib/personas'
import { whoThisHelps } from '@/lib/whoThisHelps'
import { useThemeBreakdown } from '@/lib/vault'

/**
 * The customer groups, among those the team has written personas for, that raised this theme. Personas are optional:
 * with none that match, this renders nothing at all (no empty state, no prompt to write them).
 */
export function WhoThisHelps({ themeId, campaignId }: { themeId: string; campaignId: string }) {
  const personas = usePersonas(campaignId)
  const breakdown = useThemeBreakdown(themeId)
  const rows = whoThisHelps(personas.data ?? [], breakdown.data?.segments ?? [])
  if (rows.length === 0) return null
  return (
    <section aria-label="Who this helps" className="space-y-3 rounded-card border border-line bg-card p-5">
      <div>
        <h3 className="text-sm font-semibold text-ink">Who this helps</h3>
        <p className="mt-0.5 text-xs text-muted">Customer groups that raised this, from the personas you have written.</p>
      </div>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <InnerCard className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">{r.name}</p>
                <p className="truncate text-xs text-muted">{r.segment}</p>
              </div>
              <p className="shrink-0 text-right text-xs text-muted tabular-nums">
                {r.insights} {r.insights === 1 ? 'pain point' : 'pain points'} · <span className="font-medium text-ink">{r.percent}%</span>
              </p>
            </InnerCard>
          </li>
        ))}
      </ul>
    </section>
  )
}
