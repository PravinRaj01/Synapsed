import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { Bot, Braces, Database, Sparkles } from 'lucide-react'
import { cn } from '@/lib/cn'
import { formatDuration, KIND_LABEL, STATUS_LABEL, STATUS_STYLE, tokensText, type PipelineNode, type StepState } from '@/lib/lab'

export type StepNodeData = { step: PipelineNode; state: StepState; onOpen: (id: string) => void; current: boolean } & Record<string, unknown>
export type StepFlowNode = Node<StepNodeData, 'step'>

const KIND_ICON = { llm: Sparkles, agent: Bot, store: Database, code: Braces } as const

/** What a step looks like in a list or on the canvas: name, how it works, and what it did in the chosen run. */
export function StepSummary({ step, state }: { step: PipelineNode; state: StepState }) {
  const Icon = KIND_ICON[step.kind as keyof typeof KIND_ICON] ?? Braces
  return (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Icon className="size-4 text-muted" aria-hidden />
          {step.label}
        </span>
        <span className="rounded-full bg-inner px-2 py-0.5 text-[11px] font-medium text-muted">{KIND_LABEL[step.kind] ?? step.kind}</span>
      </span>
      <span className="mt-1.5 block text-xs text-muted">
        <span className={cn('font-medium', state.status === 'done' && 'text-positive', state.status === 'error' && 'text-negative', state.status === 'running' && 'text-accent')}>{STATUS_LABEL[state.status]}</span>
        {state.status !== 'idle' && state.tokens > 0 && <> · {tokensText(state.tokens)}</>}
        {state.status !== 'idle' && state.latencyMs > 0 && <> · {formatDuration(state.latencyMs)}</>}
      </span>
      {state.model && <span className="mt-0.5 block truncate text-[11px] text-muted">{state.model}</span>}
    </>
  )
}

const hidden = '!size-1 !border-0 !bg-transparent'

/** One pipeline step on the canvas. */
export function StepNode({ data }: NodeProps<StepFlowNode>) {
  const { step, state, onOpen, current } = data
  return (
    <div className={cn('w-44 rounded-card border bg-card p-3 text-left shadow-card', STATUS_STYLE[state.status], current && 'outline outline-2 outline-offset-2 outline-ink')}>
      <Handle type="target" position={Position.Left} id="in" isConnectable={false} className={hidden} />
      <Handle type="source" position={Position.Right} id="out" isConnectable={false} className={hidden} />
      <Handle type="target" position={Position.Top} id="top" isConnectable={false} className={hidden} />
      <Handle type="source" position={Position.Bottom} id="bottom" isConnectable={false} className={hidden} />
      <StepSummary step={step} state={state} />
      <button type="button" onClick={() => onOpen(step.id)} aria-label={`Open ${step.label}`} className="nodrag nopan -ml-1 mt-1 rounded-full px-2 py-1.5 text-xs font-medium text-accent hover:bg-accent-tint hover:underline">
        Details
      </button>
    </div>
  )
}
