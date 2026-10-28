import type { NodeState } from '@/lib/workflow/execute'
import { StatusChip } from './NodeResult'

/** What happened to a node in the last run: its state, any error, and a step-by-step log. */
export function RunInfo({ state }: { state: NodeState | undefined }) {
  if (!state || (state.status === 'idle' && !state.message && state.log.length === 0)) return null
  return (
    <section aria-label="Last run" className="space-y-2 rounded-inner bg-inner p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-ink">Last run</h3>
        <StatusChip status={state.status} />
      </div>
      {state.message && <p role={state.status === 'error' ? 'alert' : undefined} className={`text-xs ${state.status === 'error' ? 'text-negative' : 'text-muted'}`}>{state.message}</p>}
      {state.log.length > 0 && (
        <ol className="max-h-40 space-y-0.5 overflow-y-auto text-xs text-muted" aria-label="Log">
          {state.log.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      )}
    </section>
  )
}
