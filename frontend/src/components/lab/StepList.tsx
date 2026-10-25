import { cn } from '@/lib/cn'
import { STATUS_STYLE, type Pipeline, type StepState } from '@/lib/lab'
import { StepSummary } from './StepNode'

/** The pipeline as an ordered list: the same steps and states as the canvas, for phones, keyboards and screen readers. */
export function StepList({ pipeline, states, onOpen }: { pipeline: Pipeline; states: Map<string, StepState>; onOpen: (id: string) => void }) {
  return (
    <ol className="space-y-2" aria-label="Pipeline steps">
      {pipeline.nodes.map((step, i) => {
        const state = states.get(step.id) ?? { status: 'idle' as const, tokens: 0, latencyMs: 0, model: null, events: 0 }
        return (
          <li key={step.id} className={cn(step.virtual && 'ml-6')}>
            <button type="button" onClick={() => onOpen(step.id)} aria-label={`Open ${step.label}`} className={cn('block w-full rounded-card border bg-card p-3 text-left shadow-card', STATUS_STYLE[state.status])}>
              <span className="mb-1 block text-[11px] text-muted">{step.virtual ? 'Inside clustering' : `Step ${i + 1}`}</span>
              <StepSummary step={step} state={state} />
              <span className="mt-1 block text-xs text-muted">{step.description}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
