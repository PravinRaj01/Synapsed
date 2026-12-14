import { useQuery } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'
import { stepLabel, stepTime } from './vaultLogic'

export type RunSummary = components['schemas']['RunSummaryOut']
export type RunEvent = components['schemas']['RunEventOut']

/** The earlier runs of one node of a workflow, newest first. */
export function useNodeRuns(campaignId: string, workflowId: string | null, nodeId: string) {
  return useQuery({
    queryKey: ['runs', campaignId, workflowId, nodeId],
    enabled: !!workflowId,
    queryFn: async () => {
      const runs = await unwrap(api.GET('/api/v1/runs', { params: { query: { campaign_id: campaignId, workflow_id: workflowId! } } }))
      return runs.filter((r) => r.node_id === nodeId)
    },
  })
}

export function useRunDetail(runId: string | null) {
  return useQuery({
    queryKey: ['runs', 'detail', runId],
    enabled: !!runId,
    queryFn: () => unwrap(api.GET('/api/v1/runs/{run_id}', { params: { path: { run_id: runId! } } })),
  })
}

export type AuditStep = { node: string; label: string; status: RunEvent['status']; model: string | null; tokens: number | null; time: string | null; prompt: string | null; input: string | null; output: string | null }

/** Text for a stored value: strings as they are, anything else as indented JSON; null when there is nothing. */
export function show(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

/** The first `limit` characters, cut at a line end when one is near, and whether anything was left out. */
export function clip(text: string, limit = 500): { text: string; cut: boolean } {
  if (text.length <= limit) return { text, cut: false }
  const head = text.slice(0, limit)
  const newline = head.lastIndexOf('\n')
  return { text: (newline > limit * 0.6 ? head.slice(0, newline) : head).trimEnd(), cut: true }
}

function toStep(e: RunEvent): AuditStep {
  return {
    node: e.node, label: stepLabel(e.node)!, status: e.status, model: e.model_used, tokens: e.tokens,
    time: e.latency_ms != null ? stepTime(e.latency_ms) : null, prompt: show(e.prompt), input: show(e.input), output: show(e.output),
  }
}

/** One step per pipeline stage that finished or failed: running markers and bookkeeping events are left out. */
export function auditSteps(events: RunEvent[]): AuditStep[] {
  return events.filter((e) => e.status !== 'running' && stepLabel(e.node)).map(toStep)
}

/** The stored events of one pipeline stage, and the stages it ran inside it (the close calls inside grouping). */
export type StepGroup = { node: string; label: string; steps: AuditStep[]; inner: StepGroup[] }

/**
 * The run's steps grouped so it reads as its stages: repeated events of one stage in a row become one group, and a
 * stage with no start marker of its own (a close call) goes inside the stage that was running at the time.
 */
export function groupSteps(events: RunEvent[]): StepGroup[] {
  const top: StepGroup[] = []
  let open: StepGroup | null = null // the stage whose start marker came last
  const addTo = (list: StepGroup[], e: RunEvent) => {
    const last = list.at(-1)
    if (last?.node === e.node) last.steps.push(toStep(e))
    else list.push({ node: e.node, label: stepLabel(e.node)!, steps: [toStep(e)], inner: [] })
  }
  events.forEach((e, i) => {
    if (!stepLabel(e.node)) return
    // Inside the open stage only while it is still running: it finishes after this event.
    const inside = open && open.node !== e.node && events.slice(i + 1).some((x) => x.node === open!.node && x.status !== 'running')
    if (e.status === 'running') {
      if (top.at(-1)?.node !== e.node) top.push({ node: e.node, label: stepLabel(e.node)!, steps: [], inner: [] })
      open = top.at(-1)!
    } else if (inside) {
      addTo(open!.inner, e)
    } else if (open?.node === e.node) {
      open.steps.push(toStep(e))
    } else {
      addTo(top, e)
      open = null
    }
  })
  return top.filter((g) => g.steps.length || g.inner.length)
}

/** Every step in a group, its inner stages included. */
export function allSteps(group: StepGroup): AuditStep[] {
  return [...group.steps, ...group.inner.flatMap(allSteps)]
}
