import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/Card'
import { cn } from '@/lib/cn'

/** The route from nothing to results, shown beside every empty page so it is clear what comes next. */
export const NEXT_STEPS = [
  { title: 'Add sources', text: 'Upload interviews, tickets or surveys, or paste text. Personal details are hidden first.' },
  { title: 'Approve what to use', text: 'Look over what was added and approve it. Nothing is analysed before you do.' },
  { title: 'Run the analysis', text: 'The AI pulls out each pain point with the customer’s own quote and groups similar ones into themes.' },
  { title: 'Read the results', text: 'Themes ranked by impact, a roadmap and a dashboard, each traced back to a quote.' },
] as const

export type Item = { title: string; text: string }

type Props = {
  icon: ReactNode
  title: string
  children?: ReactNode
  actions?: ReactNode
  /** Which step (0 to 3) the person is on, when it is known. Earlier steps show as done. */
  current?: number
  /** Replaces the route on the right (the Dashboard already shows the route in its checklist). */
  heading?: string
  items?: readonly Item[]
  /** Number the items (a route), or mark them with dots (a list of things that are not in order). */
  numbered?: boolean
}

/** An empty page: what is missing and how to fix it on the left, the whole route and where you are on it on the right. */
export function NextSteps({ icon, title, children, actions, current, heading = 'What happens next', items = NEXT_STEPS, numbered = true }: Props) {
  return (
    <Card className="grid overflow-hidden p-0 md:grid-cols-[1.1fr_1fr]">
      <div className="flex flex-col items-start gap-3 p-6 sm:p-8">
        <span className="grid size-12 place-items-center rounded-full bg-accent-tint text-accent">{icon}</span>
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
        {children && <p className="max-w-md text-sm text-muted">{children}</p>}
        {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="border-t border-line bg-inner p-6 sm:p-8 md:border-t-0 md:border-l">
        <div className="flex items-baseline justify-between text-xs">
          <h3 className="font-semibold tracking-wide text-muted uppercase">{heading}</h3>
          {current !== undefined && <span className="text-accent">Step {current + 1} of {items.length}</span>}
        </div>
        <ol className="mt-4 space-y-4" aria-label={heading}>
          {items.map((s, i) => {
            const done = current !== undefined && i < current
            const here = i === current
            return (
              <li key={s.title} aria-current={here ? 'step' : undefined} className="flex gap-3">
                <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold', done ? 'bg-accent text-white' : here ? 'bg-ink text-ink-contrast' : 'bg-card text-muted')}>
                  {done ? <Check className="size-3.5" aria-hidden /> : numbered ? i + 1 : <span className="size-1.5 rounded-full bg-accent" />}
                </span>
                <div>
                  <p className={cn('text-sm', here ? 'font-medium text-ink' : 'text-muted')}>{s.title}</p>
                  <p className="mt-0.5 text-xs text-muted">{s.text}</p>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
    </Card>
  )
}
