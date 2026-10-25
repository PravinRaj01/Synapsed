import { useQuery } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'

export type Pipeline = components['schemas']['PipelineOut']
export type PipelineNode = components['schemas']['PipelineNodeOut']
export type PipelineEdge = components['schemas']['PipelineEdgeOut']
export type RunSummary = components['schemas']['RunSummaryOut']
export type RunDetail = components['schemas']['RunDetailOut']
export type RunEvent = components['schemas']['RunEventOut']

/** What the canvas needs from an event; a stored run event and a live trace event both fit. */
export type StepEvent = { node: string; status: 'running' | 'done' | 'error'; model_used?: string | null; tokens?: number | null; latency_ms?: number | null }

export type StepState = {
  status: 'idle' | 'running' | 'done' | 'error'
  tokens: number
  latencyMs: number
  model: string | null
  events: number
}

const IDLE: StepState = { status: 'idle', tokens: 0, latencyMs: 0, model: null, events: 0 }

/**
 * The state of every step after a list of events. A step that has finished stays finished when it starts again for
 * the next source or batch; only an error replaces it. Tokens and time add up across a step's events. Events for
 * names that are not on the canvas (the run marker) are ignored.
 */
export function nodeStates(events: StepEvent[], known: string[]): Map<string, StepState> {
  const states = new Map<string, StepState>(known.map((id) => [id, { ...IDLE }]))
  for (const e of events) {
    const s = states.get(e.node)
    if (!s) continue
    s.events += 1
    s.tokens += e.tokens ?? 0
    s.latencyMs += e.latency_ms ?? 0
    if (e.model_used) s.model = e.model_used
    if (e.status === 'error') s.status = 'error'
    else if (e.status === 'done') s.status = s.status === 'error' ? 'error' : 'done'
    else if (s.status === 'idle') s.status = 'running'
  }
  return states
}

/** The events that appear on the canvas, in order: the frames of a replay. */
export function replayFrames<T extends StepEvent>(events: T[], known: string[]): T[] {
  const ids = new Set(known)
  return events.filter((e) => ids.has(e.node))
}

/** The step a frame is about, in words, e.g. "Extract is working" or "Cluster finished". */
export function frameText(event: StepEvent | undefined, labels: Record<string, string>): string {
  if (!event) return 'Nothing has happened yet'
  const label = labels[event.node] ?? event.node
  return event.status === 'running' ? `${label} is working` : event.status === 'done' ? `${label} finished` : `${label} failed`
}

export type Placed = { id: string; x: number; y: number }
export const GRID = { stepX: 230, stepY: 130 }

/** Left to right in pipeline order; a step inside another (the agent in clustering) sits directly below its parent. */
export function layoutNodes(nodes: PipelineNode[]): Placed[] {
  const placed: Placed[] = []
  let column = 0
  const columnOf = new Map<string, number>()
  for (const n of nodes) {
    if (n.virtual && n.parent && columnOf.has(n.parent)) {
      placed.push({ id: n.id, x: columnOf.get(n.parent)! * GRID.stepX, y: GRID.stepY })
      continue
    }
    columnOf.set(n.id, column)
    placed.push({ id: n.id, x: column * GRID.stepX, y: 0 })
    column += 1
  }
  return placed
}

/** The ring and tint of a step by what it is doing. Text says the same, so colour is never the only signal. */
export const STATUS_STYLE: Record<StepState['status'], string> = {
  idle: 'border-line',
  running: 'border-accent ring-2 ring-accent/40 motion-safe:animate-pulse',
  done: 'border-positive',
  error: 'border-negative ring-2 ring-negative/30',
}

export const KIND_LABEL: Record<string, string> = { llm: 'Model', agent: 'Agent', store: 'Database', code: 'Code' }
export const STATUS_LABEL: Record<StepState['status'], string> = { idle: 'Not run', running: 'Working', done: 'Done', error: 'Failed' }

/** "1.2 s" or "340 ms". */
export function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s` : `${Math.round(ms)} ms`
}

export const tokensText = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'token' : 'tokens'}`

/** A value as readable JSON, cut at `limit` characters with `truncated` set when something was left out. */
export function preview(value: unknown, limit = 600): { text: string; truncated: boolean } {
  if (value === null || value === undefined) return { text: '', truncated: false }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return text.length > limit ? { text: text.slice(0, limit).trimEnd() + '…', truncated: true } : { text, truncated: false }
}

/** "25 Oct, 14:05 · done · 3,200 tokens" for the run picker. */
export function runLabel(run: RunSummary): string {
  const when = new Date(run.started_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return `${when} · ${run.status} · ${tokensText(run.tokens)}`
}

export const isLive = (status: string | undefined): boolean => status === 'running'

// ---------------------------------------------------------------- data

export function usePipeline() {
  return useQuery({ queryKey: ['pipeline'], staleTime: 60 * 60_000, queryFn: () => unwrap(api.GET('/api/v1/pipeline', {})) })
}

export function useRuns(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['runs', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/runs', { params: { query: { campaign_id: campaignId! } } })),
    // a run that is still going is followed until it ends
    refetchInterval: (q) => (q.state.data?.some((r) => isLive(r.status)) ? 3000 : false),
  })
}

export function useRunDetail(runId: string | null | undefined) {
  return useQuery({
    queryKey: ['run', runId],
    enabled: !!runId,
    queryFn: () => unwrap(api.GET('/api/v1/runs/{run_id}', { params: { path: { run_id: runId! } } })),
    refetchInterval: (q) => (isLive(q.state.data?.status) && !document.hidden ? 2000 : false),
  })
}
