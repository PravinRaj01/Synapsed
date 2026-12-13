import type { components } from '@/api/schema'
import { api, unwrap } from './api'
import { ApiError } from './errors'
import { postStream, type SseEvent } from './sse'
import { MAX_BATCHES, shouldContinue, totalSummaries, type RunSummary, type TraceEvent } from './vaultLogic'

export type AnalysisHandlers = {
  /** A step started or finished; `batch` counts from 1. */
  onTrace?: (event: TraceEvent, batch: number) => void
  /** A batch finished. */
  onBatch?: (summary: RunSummary, batch: number) => void
  /** The connection dropped while the server kept working: the batch is now followed by asking for the run's record. */
  onFollow?: (batch: number) => void
}

export type AnalysisOptions = components['schemas']['AnalysisOptions']
export type AnalysisOrigin = components['schemas']['AnalysisOrigin']

/**
 * What to analyse and how: only these sources, with this run's own settings, started by this workflow node. All optional.
 * `resume` is a run the server already has going: its batch is followed instead of starting one, then the rest follow.
 */
export type AnalysisScope = { resourceIds?: string[]; options?: AnalysisOptions; origin?: AnalysisOrigin; resume?: string }

export type AnalysisOutcome = { summary: RunSummary; batches: number; stopped: 'finished' | 'stuck' | 'limit' | 'cancelled' }

type RunDetail = components['schemas']['RunDetailOut']

/**
 * How a dropped batch is followed: where its record comes from (events after the first `after`), how often to ask and for
 * how long at most. `findLive` finds the run another page started, for a page that is only following.
 */
export type Follow = {
  fetchRun: (runId: string, after: number, signal?: AbortSignal) => Promise<RunDetail>
  pollMs: number
  maxMs: number
  findLive?: (campaignId: string) => Promise<LiveRun | null>
}

const fetchRun: Follow['fetchRun'] = (runId, after, signal) =>
  unwrap(api.GET('/api/v1/runs/{run_id}', { params: { path: { run_id: runId }, query: { after } }, signal }))
const endOf = (events: RunDetail['events']) => [...events].reverse().find((e) => e.node === RUN_NODE && e.status === 'done')

/** Every few seconds; the server calls a run dead after six silent minutes, which ends the wait before maxMs does. */
export const FOLLOW: Follow = { fetchRun, pollMs: 3000, maxMs: 15 * 60_000, findLive: (campaignId) => findLiveRun(campaignId) }

const RUN_NODE = 'run' // the server's start and end marker for a run
const FAILED = 'The analysis failed. Resources that were not finished will be picked up by the next run.'
const DROPPED = 'The connection closed before the analysis finished. Run it again; finished sources are kept.'
const STOPPED = 'The analysis stopped before it finished. Run it again; finished sources are kept.'

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
  })
}

/**
 * A request can be cut off (Vercel ends it at 300 s) while the server goes on with the batch and writes every step
 * down. Read that record until the run ends: replay the steps not seen yet, then hand back its summary.
 */
async function followRun(runId: string, seen: number, batch: number, handlers: AnalysisHandlers, follow: Follow, signal?: AbortSignal, dropped = true): Promise<RunSummary> {
  if (dropped) handlers.onFollow?.(batch)
  const until = Date.now() + follow.maxMs
  let misses = 0
  while (Date.now() < until) {
    await wait(follow.pollMs, signal)
    let detail: RunDetail
    try {
      detail = await follow.fetchRun(runId, seen, signal) // only what is new: stored events carry their prompts
      misses = 0
    } catch (e) {
      if (signal?.aborted || ++misses >= 3) throw e // a blip is retried; three in a row is not a blip
      continue
    }
    for (const e of detail.events) {
      handlers.onTrace?.({ node: e.node, status: e.status, model_used: e.model_used ?? undefined, tokens: e.tokens ?? undefined, latency_ms: e.latency_ms ?? undefined, output: e.output }, batch)
    }
    seen += detail.events.length
    if (detail.status === 'done') {
      const end = endOf(detail.events) ?? endOf((await follow.fetchRun(runId, 0, signal)).events) // the stream may have brought the end marker already
      if (end?.output) return end.output as RunSummary
      throw new Error(DROPPED)
    }
    if (detail.status === 'error') throw new Error(FAILED)
    if (detail.status === 'stale' || detail.status === 'unknown') throw new Error(STOPPED)
  }
  throw new Error(STOPPED)
}

/**
 * Analyse a campaign's approved sources. The server takes one batch per request, so ask again while sources remain.
 * Stops early, without looping forever, if a batch makes no progress. A refused request (409 already running, 429
 * rate limit) throws the ApiError from the stream; a failed run throws an Error with the server's message.
 * With a scope, "remaining" counts only the named sources, so the loop ends when those are done.
 * If the connection drops once the server has started the batch, the batch is followed through its stored record.
 */
export async function runAnalysis(
  campaignId: string,
  handlers: AnalysisHandlers = {},
  signal?: AbortSignal,
  stream: (path: string, body: unknown, signal?: AbortSignal) => AsyncGenerator<SseEvent> = postStream,
  scope: AnalysisScope = {},
  follow: Follow = FOLLOW,
): Promise<AnalysisOutcome> {
  const body = {
    campaign_id: campaignId,
    ...(scope.resourceIds ? { resource_ids: scope.resourceIds } : {}),
    ...(scope.options ? { options: scope.options } : {}),
    ...(scope.origin ? { origin: scope.origin } : {}),
  }
  const summaries: RunSummary[] = []
  for (let batch = 1; batch <= MAX_BATCHES; batch++) {
    if (signal?.aborted) return { summary: totalSummaries(summaries), batches: summaries.length, stopped: 'cancelled' }
    let summary: RunSummary | null = null
    if (batch === 1 && scope.resume) {
      summary = await followRun(scope.resume, 0, batch, handlers, follow, signal, false) // already going: replay it from the start
      summaries.push(summary)
      handlers.onBatch?.(summary, batch)
      if (!shouldContinue(summary, batch)) return { summary: totalSummaries(summaries), batches: batch, stopped: summary.remaining === 0 ? 'finished' : 'stuck' }
      continue
    }
    let failed: string | null = null
    let runId: string | null = null
    let seen = 0 // trace events received, which are the run's stored events in the same order
    try {
      for await (const { event, data } of stream('/api/v1/analyze', body, signal)) {
        if (event === 'run') runId = (data as { run_id?: string }).run_id ?? null
        else if (event === 'trace') {
          seen++
          handlers.onTrace?.(data as TraceEvent, batch)
        } else if (event === 'summary') summary = data as RunSummary
        else if (event === 'error') {
          failed = (data as { message?: string }).message ?? 'The analysis failed.'
          break
        }
      }
    } catch (e) {
      // A page that is only following a run another page started (scope.resume) can be beaten to the next batch by that
      // page: the server refuses the second request as already running. Follow the batch that page started instead.
      const beaten = scope.resume && !runId && e instanceof ApiError && e.status === 409
      const live = beaten ? await follow.findLive?.(campaignId) : null
      if (live) summary = await followRun(live.runId, 0, batch, handlers, follow, signal, false)
      else if (!runId || signal?.aborted || e instanceof ApiError) throw e // refused, stopped, or cut off before the run began
    }
    if (failed) throw new Error(failed)
    if (!summary && runId) summary = await followRun(runId, seen, batch, handlers, follow, signal)
    if (!summary) throw new Error(DROPPED)
    summaries.push(summary)
    handlers.onBatch?.(summary, batch)
    if (!shouldContinue(summary, batch)) {
      const stopped = summary.remaining === 0 ? 'finished' : batch >= MAX_BATCHES ? 'limit' : 'stuck'
      return { summary: totalSummaries(summaries), batches: batch, stopped }
    }
  }
  return { summary: totalSummaries(summaries), batches: summaries.length, stopped: 'limit' }
}

/** A Vault run the server is still working on for this campaign (started before a reload, or in another tab). */
export type LiveRun = { runId: string; resourceIds?: string[]; total: number }

/**
 * Ask the server whether an analysis is under way for this campaign, so a page that did not start it can follow it.
 * Runs a Laboratory workflow started are left to the workflow. `total` is what the run set out to read: its own sources
 * when it was limited to some, otherwise every approved source not analysed yet (the batch under way included).
 */
export async function findLiveRun(campaignId: string): Promise<LiveRun | null> {
  const runs = await unwrap(api.GET('/api/v1/runs', { params: { query: { campaign_id: campaignId } } }))
  const live = runs.find((r) => r.status === 'running' && !r.workflow_id)
  if (!live) return null
  const start = (await fetchRun(live.run_id, 0)).events.find((e) => e.node === RUN_NODE && e.status === 'running')
  const resourceIds = ((start?.input ?? {}) as { resource_ids?: string[] | null }).resource_ids ?? undefined
  if (resourceIds) return { runId: live.run_id, resourceIds, total: resourceIds.length }
  const sources = await unwrap(api.GET('/api/v1/resources', { params: { query: { campaign_id: campaignId, status: 'approved' } } }))
  return { runId: live.run_id, total: sources.filter((s) => s.status === 'approved' && !s.analyzed_at).length }
}
