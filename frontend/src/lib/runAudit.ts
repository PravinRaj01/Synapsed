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

/** One step per pipeline stage that finished or failed: running markers and bookkeeping events are left out. */
export function auditSteps(events: RunEvent[]): AuditStep[] {
  return events
    .filter((e) => e.status !== 'running' && stepLabel(e.node))
    .map((e) => ({
      node: e.node, label: stepLabel(e.node)!, status: e.status, model: e.model_used, tokens: e.tokens,
      time: e.latency_ms != null ? stepTime(e.latency_ms) : null, prompt: show(e.prompt), input: show(e.input), output: show(e.output),
    }))
}
