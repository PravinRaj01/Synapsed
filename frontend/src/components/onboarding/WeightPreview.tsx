import { weightPreview } from '@/lib/onboarding'

const n = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: 1 })

/** A made-up example, from the weights typed so far, of how a customer group's weight changes the ranking. */
export function WeightPreview({ segments }: { segments: { name: string; weight: number }[] }) {
  const p = weightPreview(segments)
  if (!p) return null
  const { high, low } = p
  return (
    <aside aria-label="How the weights change the ranking" className="rounded-inner bg-inner p-4 text-sm">
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">Example with made-up numbers</p>
      <p className="mt-2 text-muted">
        Say two problems have the same severity (3 out of 5). One is raised by <strong className="text-ink">1 {high.name}</strong> customer, the other by{' '}
        <strong className="text-ink">{low.mentions} {low.name}</strong> {low.mentions === 1 ? 'customer' : 'customers'}.
      </p>
      <ul className="mt-3 space-y-1.5">
        <li className="flex justify-between gap-3"><span className="text-muted">1 × {high.name} (counts {n(high.weight)}×)</span><span className="font-medium text-ink">{n(high.points)} points</span></li>
        <li className="flex justify-between gap-3"><span className="text-muted">{low.mentions} × {low.name} (counts {n(low.weight)}×)</span><span className="font-medium text-ink">{n(low.points)} points</span></li>
      </ul>
      <p className="mt-3 text-xs text-muted">So the one {high.name} customer ranks the problem higher. You can change the weights later in Settings.</p>
    </aside>
  )
}
