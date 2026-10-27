import { Link } from 'react-router'
import { runLabel } from '@/lib/lab'
import type { NodeState } from '@/lib/workflow/execute'
import { useWorkflowRuns } from '@/lib/workflow/runs'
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

/** Earlier runs this Analyse node started, each opening in the Pipeline view where it can be replayed step by step. */
export function EarlierRuns({ campaignId, workflowId, nodeId }: { campaignId: string; workflowId: string | null; nodeId: string }) {
  const runs = useWorkflowRuns(campaignId, workflowId)
  const mine = (runs.data ?? []).filter((r) => r.node_id === nodeId).slice(0, 5)
  if (mine.length === 0) return null
  return (
    <section aria-label="Earlier runs" className="space-y-1">
      <h3 className="text-xs font-medium text-muted">Earlier runs</h3>
      <ul className="space-y-0.5">
        {mine.map((r) => (
          <li key={r.run_id}><Link to={`/laboratory/pipeline?run=${r.run_id}`} className="text-xs text-accent hover:underline">{runLabel(r)}: replay</Link></li>
        ))}
      </ul>
    </section>
  )
}
