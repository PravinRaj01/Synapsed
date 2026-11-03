import { Background, BackgroundVariant, ReactFlow, useReactFlow, type Edge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Play, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { WorkflowNodeCard, type FlowNode } from '@/components/lab/builder/WorkflowNode'
import type { PreviewProps } from './PreviewFrame'
import { Button } from '@/components/ui/Button'
import { SAMPLE } from '@/landing/sample'
import { useTheme } from '@/stores/theme'
import { useWide } from '@/lib/useWide'
import { edgeLook } from '@/lib/workflow/edgeLook'
import type { NodeState } from '@/lib/workflow/execute'
import { STARTER } from '@/lib/workflow/starter'
import type { WNode } from '@/lib/workflow/registry'

const nodeTypes = { step: WorkflowNodeCard }
const ORDER = ['source-1', 'analyse-1', 'themes-1', 'chart-1', 'roadmap-1'] as const
const TICK = 800 // ms per half step: one step is "running", then "done"
const HOLD = 4000 // how long the finished workflow stays before it runs again

// Where each step sits: left to right on a wide screen, one under the other on a phone.
const WIDE: Record<string, { x: number; y: number }> = { 'source-1': { x: 0, y: 60 }, 'analyse-1': { x: 290, y: 60 }, 'themes-1': { x: 580, y: 0 }, 'chart-1': { x: 580, y: 330 }, 'roadmap-1': { x: 940, y: 0 } }
const NARROW: Record<string, { x: number; y: number }> = { 'source-1': { x: 0, y: 0 }, 'analyse-1': { x: 0, y: 115 }, 'themes-1': { x: 0, y: 230 }, 'chart-1': { x: 0, y: 345 }, 'roadmap-1': { x: 0, y: 460 } }

const mention = (n: number) => (SAMPLE.themes[n] ? { label: SAMPLE.themes[n].label, value: SAMPLE.themes[n].business_impact, mentions: SAMPLE.themes[n].frequency } : null)

/** What a finished step shows inside its node: the same result view the builder draws, from the sample. */
function finished(id: string, rich: boolean): NodeState {
  const done: NodeState = { status: 'done', log: [] }
  if (!rich) return done // on a phone the steps are small and close: just show that they finished
  if (id === 'themes-1') return { ...done, result: { kind: 'themes', rows: [0, 1, 2, 3].flatMap((n) => mention(n) ?? []), measure: 'impact', unit: 'impact' } }
  if (id === 'chart-1') return { ...done, result: { kind: 'chart', spec: SAMPLE.charts.bySegment[''].spec, result: SAMPLE.charts.bySegment[''].result } }
  if (id === 'roadmap-1') return { ...done, result: { kind: 'roadmap', items: SAMPLE.roadmap.slice(0, 3) } }
  return done
}

/** Phase 0 is before the run. Step n is "running" at phase 2n+1 and "done" from phase 2n+2. */
function stateAt(id: string, phase: number, rich: boolean): NodeState {
  const n = ORDER.indexOf(id as (typeof ORDER)[number])
  if (phase === 0) return { status: 'idle', log: [] }
  if (phase >= 2 * n + 2) return finished(id, rich)
  if (phase === 2 * n + 1) return { status: 'running', log: [] }
  return { status: 'queued', log: [] }
}

/** Fit the view again when the finished results make the nodes bigger (or the screen changes), so nothing is cut off. */
function Refit({ when }: { when: string }) {
  const { fitView } = useReactFlow()
  useEffect(() => {
    const timer = window.setTimeout(() => fitView({ padding: 0.08, maxZoom: 1, duration: 300 }), 80)
    return () => window.clearTimeout(timer)
  }, [when, fitView])
  return null
}

/** The workflow builder, read-only, running the starter workflow when it comes into view. Press Run to watch it again. */
export default function BuilderPreview({ active }: PreviewProps) {
  const wide = useWide()
  const theme = useTheme((s) => s.theme)
  const last = 2 * ORDER.length + 1
  const still = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const [phase, setPhase] = useState(still ? last : 0)

  // Starts once the example is properly on screen, steps through, holds the finished picture, then runs again.
  useEffect(() => {
    if (!active || still) return
    const timer = window.setTimeout(() => setPhase((p) => (p >= last ? 1 : p + 1)), phase >= last ? HOLD : TICK)
    return () => window.clearTimeout(timer)
  }, [active, still, phase, last])

  const place = wide ? WIDE : NARROW
  const nodes = useMemo<FlowNode[]>(
    () =>
      STARTER.nodes.filter((n) => (ORDER as readonly string[]).includes(n.id)).map((node: WNode) => ({
        id: node.id,
        type: 'step',
        position: place[node.id],
        draggable: false,
        connectable: false,
        selectable: false,
        deletable: false,
        data: { node, issues: [], state: stateAt(node.id, phase, wide) },
      })),
    [phase, place, wide],
  )
  const edges = useMemo<Edge[]>(
    () =>
      STARTER.edges
        .filter((e) => (ORDER as readonly string[]).includes(e.source) && (ORDER as readonly string[]).includes(e.target))
        .map((e) => ({ id: e.id, source: e.source, target: e.target, type: 'smoothstep', ...edgeLook(stateAt(e.target, phase, wide).status === 'running') })),
    [phase, wide],
  )
  const step = Math.min(ORDER.length, Math.ceil(phase / 2))
  const finishedAll = phase >= last

  return (
    <div className="text-left">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button size="sm" variant="accent" onClick={() => setPhase(1)}>
          {finishedAll ? <RotateCcw className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />} {finishedAll ? 'Run again' : 'Run'}
        </Button>
        <div className="flex min-w-40 flex-1 items-center gap-3 text-xs text-muted" role="status">
          <span className="shrink-0 tabular-nums">{phase === 0 ? 'Ready to run' : finishedAll ? 'All 5 steps done' : `Step ${step} of ${ORDER.length}`}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-inner" aria-hidden>
            <span className="block h-full rounded-full bg-accent-gradient transition-[width] duration-500" style={{ width: `${Math.min(100, (Math.floor(phase / 2) / ORDER.length) * 100)}%` }} />
          </span>
        </div>
      </div>
      <div style={{ height: 640 }} className="overflow-hidden rounded-card border border-line bg-card" aria-label="The workflow: sources, analysis, themes, a chart and the roadmap">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          colorMode={theme === 'dark' ? 'dark' : 'light'}
          fitView
          fitViewOptions={{ padding: 0.08, maxZoom: 1 }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnDrag={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          <Refit when={`${wide}-${finishedAll}`} />
        </ReactFlow>
      </div>
    </div>
  )
}
