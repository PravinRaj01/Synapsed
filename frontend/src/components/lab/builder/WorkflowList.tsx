import * as Dialog from '@radix-ui/react-dialog'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { AlertTriangle, Plus, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { CanvasBar } from '@/components/canvas/CanvasBar'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConflictBanner, SaveNote } from '@/components/ui/SaveNote'
import type { WorkflowDoc } from '@/lib/canvases'
import { MAX_NODES, inputOf, issuesFor, runOrder } from '@/lib/workflow/compile'
import { addNode, nextSpot, removeNodes, setConfig, setInput } from '@/lib/workflow/edit'
import { KINDS, PALETTE_ORDER, type Doc, type NodeType, type WNode } from '@/lib/workflow/registry'
import { STARTER } from '@/lib/workflow/starter'
import { summarize } from '@/lib/workflow/summary'
import type { useRun } from '@/lib/workflow/useRun'
import type { useWorkflow } from '@/lib/workflow/useWorkflow'
import { HelpDialog } from './HelpDialog'
import { NodeSettings } from './Inspector'
import { NodeResultView, StatusChip } from './NodeResult'
import { RunControls } from './RunControls'

/**
 * The workflow on a small screen: the nodes as cards in the order they would run. A whiteboard needs room, so here a
 * node is wired with its "Input from" menu rather than by dragging a line.
 */
export function WorkflowList({ flow, run, campaignId, onSwitch }: { flow: ReturnType<typeof useWorkflow> & { doc: Doc }; run: ReturnType<typeof useRun>; campaignId: string; onSwitch: (id: string | null) => void }) {
  const { doc, edit, issues, canManage, save } = flow
  const [openId, setOpenId] = useState<string | null>(null)
  const open = doc.nodes.find((n) => n.id === openId)
  const order = runOrder(doc)

  const add = (type: NodeType) => {
    const made = addNode(doc, type, nextSpot(doc))
    edit(() => made.doc)
    if (made.id) setOpenId(made.id)
  }

  return (
    <div className="space-y-3">
      <CanvasBar kind="workflow" campaignId={campaignId} activeId={flow.canvasId} activeName={flow.canvasName} canManage={canManage}
        blank={() => STARTER as WorkflowDoc} flush={save.flush} onSwitch={onSwitch} onAdopt={flow.adopt} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><HelpDialog /><SaveNote status={save.status} problem={save.problem} onRetry={save.retry} readonlyText="Look only: an owner or PM can change this workflow." /></div>
        {canManage && (
          <div className="flex items-center gap-1">
            <RunControls run={run} canManage={canManage} issues={issues} />
            <Button size="sm" variant="ghost" onClick={() => void flow.startAgain()}><RotateCcw className="size-3.5" aria-hidden /> Start again</Button>
            <Menu.Root>
              <Menu.Trigger asChild>
                <Button size="sm" disabled={doc.nodes.length >= MAX_NODES}><Plus className="size-4" aria-hidden /> Add a node</Button>
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content align="end" sideOffset={6} collisionPadding={12} className="anim-menu z-50 min-w-52 rounded-card border border-line bg-card p-2 shadow-lift">
                  {PALETTE_ORDER.map((type) => {
                    const Icon = KINDS[type].icon
                    return (
                      <Menu.Item key={type} onSelect={() => add(type)} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner">
                        <Icon className="size-4 text-accent" aria-hidden /> {KINDS[type].label}
                      </Menu.Item>
                    )
                  })}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          </div>
        )}
      </div>
      <ConflictBanner conflict={save.conflict} what="workflow" onKeep={save.keepMine} onLoad={save.loadTheirs} />
      {issues.filter((i) => !i.nodeId).map((i, k) => <p key={k} className="rounded-inner bg-warning-tint px-3 py-2 text-xs text-warning">{i.message}</p>)}

      <ol aria-label="Workflow steps" className="space-y-2">
        {order.map((node, i) => {
          const kind = KINDS[node.type]
          const Icon = kind.icon
          const problems = issuesFor(issues, node.id)
          const feeder = inputOf(doc, node.id)
          return (
            <li key={node.id}>
              <Card className="p-4">
                <div className="flex items-start gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><Icon className="size-4" aria-hidden /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-ink">{i + 1}. {kind.label}</h2><StatusChip status={run.states[node.id]?.status ?? 'idle'} /></div>
                    <p className="text-xs break-words text-muted">{summarize(node)}</p>
                    {feeder && <p className="mt-0.5 text-xs text-muted">Takes its input from {KINDS[feeder.type].label}</p>}
                    {run.states[node.id]?.message && run.states[node.id]?.status !== 'done' && <p className={`mt-1 text-xs ${run.states[node.id]?.status === 'error' ? 'text-negative' : 'text-warning'}`}>{run.states[node.id]?.message}</p>}
                    {run.states[node.id]?.result && <div className="mt-2"><NodeResultView state={run.states[node.id]!} /></div>}
                    {problems.map((p, k) => (
                      <p key={k} className={`mt-1 flex items-start gap-1 text-xs ${p.level === 'error' ? 'text-negative' : 'text-warning'}`}><AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />{p.message}</p>
                    ))}
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setOpenId(node.id)} aria-label={`${canManage ? 'Edit' : 'View'} ${kind.label}`}>{canManage ? 'Edit' : 'View'}</Button>
                </div>
              </Card>
            </li>
          )
        })}
      </ol>

      <Dialog.Root open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
          <Dialog.Content aria-describedby={undefined} className="anim-sheet fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-card border border-line bg-card p-4 shadow-lift outline-none">
            <div className="mb-3 flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-ink">{open ? KINDS[open.type].label : ''}</Dialog.Title>
              <Dialog.Close aria-label="Close settings" className="grid size-9 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink"><X className="size-5" aria-hidden /></Dialog.Close>
            </div>
            {open && (
              <NodeSettings
                doc={doc}
                node={open as WNode}
                campaignId={campaignId}
                workflowId={flow.canvasId}
                issues={issuesFor(issues, open.id)}
                state={run.states[open.id]}
                readOnly={!canManage}
                onConfig={(config) => edit((d) => setConfig(d, open.id, config))}
                onInput={(source) => edit((d) => setInput(d, open.id, source))}
                onRemove={() => { edit((d) => removeNodes(d, [open.id])); setOpenId(null) }}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
