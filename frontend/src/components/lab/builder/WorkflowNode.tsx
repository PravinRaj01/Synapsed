import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { memo } from 'react'
import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/cn'
import type { Issue } from '@/lib/workflow/compile'
import type { NodeState } from '@/lib/workflow/execute'
import { KINDS, type WNode } from '@/lib/workflow/registry'
import { summarize } from '@/lib/workflow/summary'
import { isRich, NodeResultView, StatusChip } from './NodeResult'

export type FlowNode = Node<{ node: WNode; issues: Issue[]; state?: NodeState }, 'step'>

const PORT_COLOR = { slice: 'var(--series-1)', themes: 'var(--series-3)' } as const
const handle = '!size-3 !border-2 !border-card'

/** One node on the canvas: what it is, what it is set to, and typed handles (sources are blue, themes another colour). */
function WorkflowNodeView({ data, selected }: NodeProps<FlowNode>) {
  const { node, issues, state } = data
  const status = state?.status ?? 'idle'
  const kind = KINDS[node.type]
  const Icon = kind.icon
  const errors = issues.filter((i) => i.level === 'error')
  return (
    <div
      className={cn('rounded-card border bg-card shadow-card transition-shadow', isRich(state) ? 'w-80' : 'w-60', selected ? 'border-accent shadow-lift ring-2 ring-accent/40' : status === 'error' || (errors.length > 0 && status === 'idle') ? 'border-negative/60' : status === 'running' ? 'border-accent ring-2 ring-accent/30' : status === 'done' ? 'border-positive/50 node-pulse-done' : 'border-line', status === 'error' && 'node-pulse-error')}
      aria-label={`${kind.label} node`}
    >
      {kind.accepts.length > 0 && (
        <Handle type="target" position={Position.Left} aria-label={`${kind.label} input`} className={handle} style={{ background: PORT_COLOR[kind.accepts[0]] }} />
      )}
      <div className="flex items-center gap-2 px-3.5 pt-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><Icon className="size-4" aria-hidden /></span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{kind.label}</h3>
        <StatusChip status={status} />
        {issues.length > 0 && status === 'idle' && (
          <span title={issues.map((i) => i.message).join('\n')} className={errors.length ? 'text-negative' : 'text-warning'}>
            <AlertTriangle className="size-4" aria-label={`${issues.length} ${issues.length === 1 ? 'problem' : 'problems'}`} />
          </span>
        )}
      </div>
      <p className="px-3.5 pt-1 text-xs break-words text-muted">{summarize(node)}</p>
      {state && state.status !== 'idle' && state.message && state.status !== 'done' && <p className={cn('px-3.5 pt-1.5 text-xs', status === 'error' ? 'text-negative' : 'text-warning')}>{state.message}</p>}
      {state?.result && <div className="px-3.5 pt-2"><NodeResultView state={state} /></div>}
      <div className="pb-3" />
      {kind.gives && <Handle type="source" position={Position.Right} aria-label={`${kind.label} output`} className={handle} style={{ background: PORT_COLOR[kind.gives] }} />}
    </div>
  )
}

export const WorkflowNodeCard = memo(WorkflowNodeView)
