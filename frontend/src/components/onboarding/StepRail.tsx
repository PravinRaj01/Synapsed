import { Check } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { cn } from '@/lib/cn'

export type RailStep = { id: string; title: string; why: string }

/**
 * The setup's progress: a bar with "Step N of M", each step with why it is asked, and what is done. A column on wide
 * screens; on a phone it sits above the form and only the current step explains itself.
 */
export function StepRail({ steps, current }: { steps: RailStep[]; current: string }) {
  const at = Math.max(0, steps.findIndex((s) => s.id === current))
  const done = Math.round((at / steps.length) * 100) // steps finished, so the bar starts empty and is full on the last step's completion
  return (
    <Card className="p-5 lg:sticky lg:top-6">
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-semibold tracking-wide text-accent uppercase">Step {at + 1} of {steps.length}</span>
        <span className="text-muted">{done}% done</span>
      </div>
      <div role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={done} className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(done, 6)}%` }} />
      </div>
      <ol className="mt-4 space-y-3" aria-label="Progress">
        {steps.map((s, i) => {
          const isCurrent = s.id === current
          return (
            <li key={s.id} aria-current={isCurrent ? 'step' : undefined} className="flex gap-3">
              <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold', i < at ? 'bg-accent text-white' : isCurrent ? 'bg-ink text-ink-contrast' : 'bg-inner text-muted')}>
                {i < at ? <Check className="size-3.5" aria-hidden /> : i + 1}
              </span>
              <div>
                <p className={cn('text-sm', isCurrent ? 'font-medium text-ink' : 'text-muted')}>{s.title}</p>
                <p className={cn('mt-0.5 text-xs text-muted', !isCurrent && 'hidden lg:block')}>{s.why}</p>
              </div>
            </li>
          )
        })}
      </ol>
    </Card>
  )
}
