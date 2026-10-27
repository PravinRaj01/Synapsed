import { ArrowRight, Check, Compass, Download, X } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/Button'
import { Card, CardTitle } from '@/components/ui/Card'
import { cn } from '@/lib/cn'
import { gettingStarted, samplePath, SAMPLES } from '@/lib/guide'
import type { Overview } from '@/lib/onboarding'
import { useSession } from '@/lib/session'
import { useGuide } from '@/stores/guide'

/** The first steps, ticked off from what is really in the campaign. The user can hide it; the account menu brings it back. */
export function GettingStarted({ overview }: { overview: Overview }) {
  const { data: user } = useSession()
  const { hidden, hide, startTour } = useGuide()
  if (!user || hidden[user.id]) return null

  const steps = gettingStarted(overview)
  const done = steps.filter((s) => s.done).length
  const finished = done === steps.length
  const current = steps.find((s) => !s.done)

  return (
    <Card className="mb-4" aria-labelledby="getting-started-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle id="getting-started-title">{finished ? 'You are all set' : 'Getting started'}</CardTitle>
          <p className="mt-1 text-sm text-muted">
            {finished ? 'Every step is done. Hide this whenever you like; it is always in your account menu.' : `${done} of ${steps.length} done. Each step ticks by itself as you go.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={startTour}>
            <Compass className="size-4" aria-hidden /> Take the tour
          </Button>
          <button type="button" onClick={() => hide(user.id)} aria-label="Hide getting started" className="grid size-8 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-inner" role="progressbar" aria-label="Getting started progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
        <div className="h-full rounded-full bg-accent-gradient transition-all motion-reduce:transition-none" style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>

      <ol className="mt-4 space-y-1">
        {steps.map((step, i) => (
          <li key={step.id}>
            <Link to={step.to} className="group flex items-center gap-3 rounded-inner p-3 transition-colors hover:bg-inner">
              <span className={cn('grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold', step.done ? 'bg-positive-tint text-positive' : step === current ? 'bg-accent-tint text-accent' : 'bg-inner text-muted')}>
                {step.done ? <Check className="size-4" aria-label="Done" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm font-medium', step.done ? 'text-muted line-through' : 'text-ink')}>{step.title}</span>
                <span className="block text-xs text-muted">{step.detail}</span>
              </span>
              {!step.done && <ArrowRight className="size-4 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" aria-hidden />}
            </Link>
          </li>
        ))}
      </ol>

      {!steps[0].done && (
        <div className="mt-3 rounded-inner bg-inner p-4">
          <p className="text-sm font-medium text-ink">No data handy? Try the sample files</p>
          <p className="mt-0.5 text-xs text-muted">An invented smart compost bin: interviews, tickets and a survey, one of them in Malay. Download them, then add them in the Vault.</p>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {SAMPLES.map((s) => (
              <li key={s.file}>
                <a href={samplePath(s.file)} download={s.file} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink hover:bg-card">
                  <Download className="size-4 shrink-0 text-accent" aria-hidden />
                  <span className="truncate">{s.title}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
