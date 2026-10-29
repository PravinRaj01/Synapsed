import { Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import { canConnect, inputOf, whyNot, type Issue } from '@/lib/workflow/compile'
import { KINDS, withDefaults, type Doc, type Full, type WNode } from '@/lib/workflow/registry'
import { summarize } from '@/lib/workflow/summary'
import type { NodeState } from '@/lib/workflow/execute'
import { SelectField } from './controls'
import { AddToStudio } from './AddToStudio'
import { RunInfo } from './RunInfo'
import { RunDetails } from './RunDetails'
import { AnalyseForm, ChartForm, FilterForm, ForecastForm, RoadmapForm, SourceForm, ThemesForm, WhatIfForm } from './forms'

type Props = {
  doc: Doc
  node: WNode
  campaignId: string
  workflowId: string | null
  issues: Issue[]
  state?: NodeState
  readOnly: boolean
  onConfig: (config: WNode['config']) => void
  onInput: (source: string | null) => void
  onRemove: () => void
  onClose: () => void
}

/** Settings for the selected node. The same content fills the side panel on a wide screen and a sheet on a small one. */
export function NodeSettings({ doc, node, campaignId, workflowId, issues, state, readOnly, onConfig, onInput, onRemove }: Omit<Props, 'onClose'>) {
  const kind = KINDS[node.type]
  const feeder = inputOf(doc, node.id)
  // Any node that could feed this one (the menu is the keyboard and phone way to wire things).
  const candidates = doc.nodes.filter((n) => n.id !== node.id && (n.id === feeder?.id || canConnect(doc, { source: n.id, target: node.id })))
  const set = onConfig as never // each form receives the settings of its own kind of node
  const form = (() => {
    switch (node.type) {
      case 'source': return <SourceForm campaignId={campaignId} config={withDefaults(node) as Full<'source'>} set={set} />
      case 'filter': return <FilterForm campaignId={campaignId} config={withDefaults(node) as Full<'filter'>} set={set} />
      case 'analyse': return <AnalyseForm config={withDefaults(node) as Full<'analyse'>} set={set} />
      case 'themes': return <ThemesForm config={withDefaults(node) as Full<'themes'>} set={set} />
      case 'chart': return <ChartForm config={withDefaults(node) as Full<'chart'>} set={set} />
      case 'roadmap': return <RoadmapForm config={withDefaults(node) as Full<'roadmap'>} set={set} />
      case 'forecast': return <ForecastForm campaignId={campaignId} config={withDefaults(node) as Full<'forecast'>} set={set} />
      case 'whatif': return <WhatIfForm campaignId={campaignId} config={withDefaults(node) as Full<'whatif'>} set={set} />
    }
  })()
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">{kind.blurb}</p>
      {issues.length > 0 && (
        <ul className="space-y-1" aria-label="Problems with this node">
          {issues.map((i, k) => (
            <li key={k} className={cn('rounded-inner px-3 py-2 text-xs', i.level === 'error' ? 'bg-negative-tint text-negative' : 'bg-warning-tint text-warning')}>{i.message}</li>
          ))}
        </ul>
      )}
      <RunInfo state={state} />
      {node.type === 'analyse' && <RunDetails campaignId={campaignId} workflowId={workflowId} nodeId={node.id} />}
      <AddToStudio campaignId={campaignId} node={node} state={state} />
      <fieldset disabled={readOnly} className="min-w-0 space-y-5 disabled:opacity-70">
        {kind.accepts.length > 0 && (
          <SelectField
            label="Input from"
            value={feeder?.id ?? ''}
            onChange={(id) => onInput(id || null)}
            options={[{ value: '', label: 'Nothing connected' }, ...candidates.map((n) => ({ value: n.id, label: `${KINDS[n.type].label}: ${summarize(n)}` }))]}
          />
        )}
        {form}
        <Button variant="ghost" size="sm" onClick={onRemove}><Trash2 className="size-3.5" aria-hidden /> Remove this node</Button>
      </fieldset>
      {readOnly && <p className="text-xs text-muted">Only an owner or PM can change the workflow.</p>}
    </div>
  )
}

/** The side panel on a wide screen. */
export function Inspector(props: Props) {
  const kind = KINDS[props.node.type]
  const Icon = kind.icon
  return (
    <aside aria-label={`${kind.label} settings`} className="absolute inset-y-3 right-3 z-10 flex w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-card border border-line bg-card shadow-lift">
      <header className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon className="size-4 text-accent" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{kind.label}</h2>
        <button type="button" onClick={props.onClose} aria-label="Close settings" className="grid size-8 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink"><X className="size-4" aria-hidden /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4"><NodeSettings {...props} /></div>
    </aside>
  )
}

export { whyNot }
