import { CircleCheck, Flame, Sparkles, TrendingUp } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import type { Overview } from '@/lib/onboarding'

const KIND = {
  spike: { label: 'Rising', icon: TrendingUp },
  new: { label: 'New', icon: Sparkles },
  severity: { label: 'More severe', icon: Flame },
} as const

/** What changed this week: themes mentioned much more than usual, new ones, or getting more severe. Each says why. */
export function Anomalies({ anomalies, enoughHistory }: { anomalies: Overview['anomalies']; enoughHistory: boolean }) {
  return (
    <Card className="h-full">
      <div className="flex items-center justify-between gap-3">
        <CardTitle>What changed this week</CardTitle>
        <Link to="/roadmap/problem-space" className="text-sm font-medium text-accent hover:underline">Problem space</Link>
      </div>
      <p className="mt-0.5 text-xs text-muted">The last 7 days against a usual week.</p>
      {!enoughHistory ? (
        <p className="mt-5 text-sm text-muted">There are not enough earlier weeks to call anything unusual yet. This fills in once there are at least two weeks of research to compare with.</p>
      ) : anomalies.length === 0 ? (
        <p className="mt-5 flex items-center gap-2 text-sm text-ink"><CircleCheck className="size-4 text-positive" aria-hidden /> Nothing unusual: every theme is close to its usual week.</p>
      ) : (
        <ul className="mt-4 space-y-3" aria-label="Unusual changes this week">
          {anomalies.map((a) => {
            const k = KIND[a.kind]
            return (
              <li key={`${a.theme_id}:${a.kind}`} className="flex items-start gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-warning-tint text-warning"><k.icon className="size-4" aria-hidden /></span>
                <span className="min-w-0 flex-1 text-sm text-ink">{a.message}</span>
                <Chip tone="warning" className="shrink-0">{k.label}</Chip>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
