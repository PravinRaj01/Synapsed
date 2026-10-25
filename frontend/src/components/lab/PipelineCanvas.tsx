import { Background, BackgroundVariant, Controls, MarkerType, MiniMap, ReactFlow, type Edge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useMemo } from 'react'
import { layoutNodes, type Pipeline, type StepState } from '@/lib/lab'
import { useTheme } from '@/stores/theme'
import { StepNode, type StepFlowNode } from './StepNode'

const nodeTypes = { step: StepNode }

/**
 * The real pipeline graph, drawn from what the server reports (so it cannot drift from the code). Solid arrows always
 * run; dashed arrows may be skipped. It is a picture, not an editor: steps cannot be moved or connected.
 */
export default function PipelineCanvas({ pipeline, states, current, onOpen }: { pipeline: Pipeline; states: Map<string, StepState>; current: string | null; onOpen: (id: string) => void }) {
  const theme = useTheme((s) => s.theme)
  const nodes = useMemo<StepFlowNode[]>(() => {
    const where = new Map(layoutNodes(pipeline.nodes).map((p) => [p.id, p]))
    return pipeline.nodes.map((step) => ({
      id: step.id,
      type: 'step',
      position: { x: where.get(step.id)?.x ?? 0, y: where.get(step.id)?.y ?? 0 },
      data: { step, state: states.get(step.id) ?? { status: 'idle', tokens: 0, latencyMs: 0, model: null, events: 0 }, onOpen, current: current === step.id },
      draggable: false,
      connectable: false,
    }))
  }, [pipeline.nodes, states, current, onOpen])

  const edges = useMemo<Edge[]>(() => {
    const running = (id: string) => states.get(id)?.status === 'running'
    return pipeline.edges
      .filter((e) => !(e.virtual && e.source === 'decide')) // the agent's loop back to clustering is drawn as one two-way arrow
      .map((e) => {
        const back = e.virtual
        return {
          id: `${e.source}-${e.target}`,
          source: e.source,
          target: e.target,
          sourceHandle: back ? 'bottom' : 'out',
          targetHandle: back ? 'top' : 'in',
          type: 'smoothstep',
          animated: running(e.target),
          label: back ? 'close calls' : undefined,
          style: { strokeWidth: 2, strokeDasharray: e.conditional ? '6 4' : undefined, stroke: 'var(--muted)' },
          markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--muted)' },
          markerStart: back ? { type: MarkerType.ArrowClosed, color: 'var(--muted)' } : undefined,
        }
      })
  }, [pipeline.edges, states])

  return (
    <div className="h-[26rem] w-full overflow-hidden rounded-card border border-line bg-card" role="group" aria-label="Pipeline canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        colorMode={theme === 'dark' ? 'dark' : 'light'}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.3}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable className="!hidden lg:!block" />
      </ReactFlow>
    </div>
  )
}
