import { Background, BackgroundVariant, Controls, MiniMap, Panel, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeChange, type NodeChange } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Maximize2, RotateCcw } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CanvasBar } from '@/components/canvas/CanvasBar'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { ConflictBanner, SaveNote } from '@/components/ui/SaveNote'
import type { WorkflowDoc } from '@/lib/canvases'
import { STARTER } from '@/lib/workflow/starter'
import { issuesFor, whyNot } from '@/lib/workflow/compile'
import { addNode, connect, moveNode, nextSpot, removeEdges, removeNodes, setConfig, setInput } from '@/lib/workflow/edit'
import { edgeLook } from '@/lib/workflow/edgeLook'
import { MAX_NODES, type Issue } from '@/lib/workflow/compile'
import type { Doc, NodeType, WNode } from '@/lib/workflow/registry'
import type { useRun } from '@/lib/workflow/useRun'
import type { useWorkflow } from '@/lib/workflow/useWorkflow'
import { useTheme } from '@/stores/theme'
import { HelpDialog } from './HelpDialog'
import { Inspector } from './Inspector'
import { RunControls } from './RunControls'
import { DRAG_TYPE, Palette } from './Palette'
import { WorkflowNodeCard, type FlowNode } from './WorkflowNode'

const nodeTypes = { step: WorkflowNodeCard }
const SNAP: [number, number] = [16, 16]
/** Room left for the palette (left) and the toolbar (top) when the workflow is fitted to the window. */
const FIT = { padding: { top: '124px', left: '190px', right: '56px', bottom: '56px' }, maxZoom: 1 } as const

type Flow = ReturnType<typeof useWorkflow> & { doc: Doc }

function Problems({ issues, onShow }: { issues: Issue[]; onShow: (nodeId: string) => void }) {
  if (issues.length === 0) return <Chip tone="positive">No problems</Chip>
  const errors = issues.filter((i) => i.level === 'error').length
  return (
    <details className="relative">
      <summary className="cursor-pointer list-none">
        <Chip tone={errors ? 'negative' : 'warning'} className="cursor-pointer">{issues.length} {issues.length === 1 ? 'thing to check' : 'things to check'}</Chip>
      </summary>
      <ul className="absolute top-full left-0 z-20 mt-2 w-72 max-w-[80vw] space-y-1 rounded-card border border-line bg-card p-2 shadow-lift">
        {issues.map((issue, i) => (
          <li key={i}>
            <button type="button" disabled={!issue.nodeId} onClick={() => issue.nodeId && onShow(issue.nodeId)} className="w-full rounded-inner px-2.5 py-1.5 text-left text-xs text-ink hover:bg-inner disabled:cursor-default disabled:hover:bg-transparent">
              <span className={issue.level === 'error' ? 'text-negative' : 'text-warning'}>{issue.level === 'error' ? 'Fix: ' : 'Note: '}</span>{issue.message}
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}

function Canvas({ flow, run, campaignId, onSwitch }: { flow: Flow; run: ReturnType<typeof useRun>; campaignId: string; onSwitch: (id: string | null) => void }) {
  const { doc, edit, issues, canManage, save } = flow
  const theme = useTheme((s) => s.theme)
  const rf = useReactFlow()
  const wrapper = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set())
  const [measured, setMeasured] = useState<Map<string, { width: number; height: number }>>(new Map())

  const nodes = useMemo<FlowNode[]>(
    () =>
      doc.nodes.map((node) => ({
        id: node.id,
        type: 'step',
        position: node.position,
        selected: selected.has(node.id),
        draggable: canManage,
        connectable: canManage,
        deletable: canManage,
        measured: measured.get(node.id),
        data: { node, issues: issuesFor(issues, node.id), state: run.states[node.id] },
      })),
    [doc.nodes, issues, selected, canManage, measured, run.states],
  )
  const edges = useMemo<Edge[]>(
    () =>
      doc.edges.map((e) => {
        // data is flowing into the node this connection points at right now
        return { id: e.id, source: e.source, target: e.target, type: 'smoothstep', selected: selectedEdges.has(e.id), deletable: canManage, ...edgeLook(run.states[e.target]?.status === 'running') }
      }),
    [doc.edges, selectedEdges, canManage, run.states],
  )

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      const moves: { id: string; x: number; y: number }[] = []
      const gone: string[] = []
      for (const c of changes) {
        if (c.type === 'position' && c.position) moves.push({ id: c.id, x: c.position.x, y: c.position.y })
        else if (c.type === 'remove') gone.push(c.id)
        else if (c.type === 'select') setSelected((s) => { const n = new Set(s); if (c.selected) n.add(c.id); else n.delete(c.id); return n })
        else if (c.type === 'dimensions' && c.dimensions) {
          const size = c.dimensions
          setMeasured((m) => (m.get(c.id)?.width === size.width && m.get(c.id)?.height === size.height ? m : new Map(m).set(c.id, { width: size.width, height: size.height })))
        }
      }
      if (moves.length || gone.length) {
        edit((d) => {
          let next = moves.reduce((acc, m) => moveNode(acc, m.id, m), d)
          if (gone.length) next = removeNodes(next, gone)
          return next
        })
        if (gone.length) setSelected((s) => new Set([...s].filter((id) => !gone.includes(id))))
      }
    },
    [edit],
  )
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const gone = changes.flatMap((c) => (c.type === 'remove' ? [c.id] : []))
      if (gone.length) edit((d) => removeEdges(d, gone))
      for (const c of changes) {
        if (c.type === 'select') setSelectedEdges((s) => { const n = new Set(s); if (c.selected) n.add(c.id); else n.delete(c.id); return n })
      }
    },
    [edit],
  )

  const add = useCallback(
    (type: NodeType, at?: { x: number; y: number }) => {
      if (!canManage || doc.nodes.length >= MAX_NODES) return
      let where = at
      if (!where) {
        const box = wrapper.current?.getBoundingClientRect()
        const centre = box ? rf.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : nextSpot(doc)
        where = { x: centre.x - 120 + (doc.nodes.length % 5) * 24, y: centre.y - 40 + (doc.nodes.length % 5) * 24 } // a little stagger, so repeated adds do not stack
      }
      const made = addNode(doc, type, where)
      edit(() => made.doc)
      if (made.id) {
        setSelected(new Set([made.id]))
        // It may have been pushed clear of other nodes, off screen: bring it into view (left of the settings panel that opens).
        const spot = made.doc.nodes.find((n) => n.id === made.id)?.position
        const box = wrapper.current?.getBoundingClientRect()
        if (spot && !at && box) {
          const p = rf.flowToScreenPosition(spot)
          // Clear of the palette (left), the settings panel that opens (right) and the toolbar (top)? Then leave the view alone.
          const visible = p.x > box.left + 210 && p.x + 240 < box.right - 350 && p.y > box.top + 110 && p.y + 100 < box.bottom - 20
          const zoom = rf.getZoom()
          if (!visible) void rf.setCenter(spot.x + 120 + 170 / zoom, spot.y + 40, { zoom, duration: 300 })
        }
      }
    },
    [canManage, doc, edit, rf],
  )

  const one = selected.size === 1 ? doc.nodes.find((n) => n.id === [...selected][0]) : undefined
  const show = (id: string) => {
    setSelected(new Set([id]))
    void rf.fitView({ nodes: [{ id }], duration: 300, maxZoom: 1, padding: 0.8 })
  }

  return (
    <div
      ref={wrapper}
      className="relative h-full w-full"
      onDragOver={(e) => {
        if (canManage && e.dataTransfer.types.includes(DRAG_TYPE)) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }
      }}
      onDrop={(e) => {
        const type = e.dataTransfer.getData(DRAG_TYPE) as NodeType
        if (!type) return
        e.preventDefault()
        const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
        add(type, { x: at.x - 120, y: at.y - 30 })
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={(c) => c.source && c.target && edit((d) => connect(d, { source: c.source!, target: c.target! }))}
        isValidConnection={(c) => !!c.source && !!c.target && whyNot(doc, { source: c.source, target: c.target }) === null}
        onConnectEnd={(_, state) => {
          // Dropped on a node but refused: say why, instead of the line silently vanishing.
          if (state.isValid !== false || !state.fromNode || !state.toNode) return
          const from = state.fromHandle?.type === 'target' ? state.toNode : state.fromNode
          const to = state.fromHandle?.type === 'target' ? state.fromNode : state.toNode
          const why = whyNot(doc, { source: from.id, target: to.id })
          if (why) toast(why)
        }}
        onPaneClick={() => { setSelected(new Set()); setSelectedEdges(new Set()) }}
        colorMode={theme === 'dark' ? 'dark' : 'light'}
        snapToGrid
        snapGrid={SNAP}
        fitView
        fitViewOptions={FIT}
        minZoom={0.2}
        maxZoom={1.6}
        deleteKeyCode={canManage ? ['Backspace', 'Delete'] : null}
        nodesDraggable={canManage}
        nodesConnectable={canManage}
        elementsSelectable
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap pannable zoomable ariaLabel="Overview of the workflow" className="!hidden md:!block" position="bottom-right" style={{ width: 140, height: 96, ...(one ? { right: 340 } : {}) }} />
        <Panel position="top-left" className="!m-3">
          <Palette onAdd={(type) => add(type)} disabled={!canManage} full={doc.nodes.length >= MAX_NODES} />
        </Panel>
        <Panel position="top-center" className="!m-3 !mx-auto max-w-[calc(100%-18rem)] space-y-2">
          <CanvasBar kind="workflow" campaignId={campaignId} activeId={flow.canvasId} activeName={flow.canvasName} canManage={canManage}
            blank={() => STARTER as WorkflowDoc} flush={save.flush} onSwitch={onSwitch} onAdopt={flow.adopt} className="mx-auto max-w-2xl rounded-full" />
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-full border border-line bg-card px-4 py-2 shadow-card">
            <span className="text-sm font-semibold text-ink">Workflow builder</span>
            <SaveNote status={save.status} problem={save.problem} onRetry={save.retry} readonlyText="Look only: an owner or PM can change this workflow." />
            <Problems issues={issues} onShow={show} />
            <RunControls run={run} canManage={canManage} issues={issues} />
            <HelpDialog />
            <Button size="sm" variant="ghost" onClick={() => rf.fitView({ ...FIT, duration: 300 })} aria-label="Fit the workflow in view"><Maximize2 className="size-3.5" aria-hidden /></Button>
            {canManage && <Button size="sm" variant="ghost" onClick={() => void flow.startAgain()}><RotateCcw className="size-3.5" aria-hidden /> Start again</Button>}
          </div>
          <ConflictBanner conflict={save.conflict} what="workflow" onKeep={save.keepMine} onLoad={save.loadTheirs} />
        </Panel>
      </ReactFlow>
      {one && (
        <Inspector
          key={one.id}
          doc={doc}
          node={one}
          campaignId={campaignId}
          workflowId={flow.canvasId}
          issues={issuesFor(issues, one.id)}
          state={run.states[one.id]}
          readOnly={!canManage}
          onConfig={(config) => edit((d) => setConfig(d, one.id, config as WNode['config']))}
          onInput={(source) => edit((d) => setInput(d, one.id, source))}
          onRemove={() => { edit((d) => removeNodes(d, [one.id])); setSelected(new Set()) }}
          onClose={() => setSelected(new Set())}
        />
      )}
    </div>
  )
}

/** The whole-page whiteboard: drag nodes in, wire them up, set each one, and it saves itself. */
export function WorkflowCanvas({ flow, run, campaignId, onSwitch }: { flow: Flow; run: ReturnType<typeof useRun>; campaignId: string; onSwitch: (id: string | null) => void }) {
  return (
    <ReactFlowProvider>
      <Canvas flow={flow} run={run} campaignId={campaignId} onSwitch={onSwitch} />
    </ReactFlowProvider>
  )
}
