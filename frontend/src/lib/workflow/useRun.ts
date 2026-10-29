import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, unwrap } from '../api'
import { runAnalysis } from '../analysis'
import { fetchChartBatch } from '../insights'
import { runWorkflow, IDLE, type Deps, type NodeState, type RunOutcome } from './execute'
import type { Doc } from './registry'

// What a run changes or reads; refetched afterwards so the rest of the app shows the new analysis.
const STALE_AFTER_ANALYSIS = new Set(['sources', 'themes', 'roadmap', 'overview', 'matrix', 'presets', 'facets', 'charts', 'runs', 'segments', 'forecast', 'notifications'])

export type RunStatus = 'idle' | 'running' | RunOutcome

/** The real calls behind a run. */
function liveDeps(campaignId: string, refresh: () => void): Deps {
  return {
    sources: () => unwrap(api.GET('/api/v1/resources', { params: { query: { campaign_id: campaignId } } })),
    themes: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/themes', { params: { path: { campaign_id: campaignId } } })),
    analyse: ({ ids, options, origin, onTrace, signal }) => runAnalysis(campaignId, { onTrace: (e) => onTrace(e) }, signal, undefined, { resourceIds: ids, options, origin }),
    charts: (specs) => fetchChartBatch(campaignId, specs),
    roadmap: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/roadmap', { params: { path: { campaign_id: campaignId } } })),
    forecast: (body) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/forecast', { params: { path: { campaign_id: campaignId } }, body })),
    whatif: (body) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/scenario', { params: { path: { campaign_id: campaignId } }, body })),
    refresh,
  }
}

/**
 * Running the open workflow: each node's state, Run and Stop. When the workflow first opens, a preview fills the nodes
 * with what is already known (no analysis, no forecast), so the canvas is never an empty diagram.
 */
export function useRun(campaignId: string, doc: Doc | null, workflowId: string | null) {
  const queryClient = useQueryClient()
  const [states, setStates] = useState<Record<string, NodeState>>({})
  const [status, setStatus] = useState<RunStatus>('idle')
  const [announcement, setAnnouncement] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const previewed = useRef(false)
  const latest = useRef({ doc, workflowId })
  latest.current = { doc, workflowId }

  const start = useCallback(
    async (preview: boolean) => {
      const current = latest.current.doc
      if (!current || abort.current) return
      const controller = new AbortController()
      abort.current = controller
      if (preview) setPreviewing(true)
      setStatus(preview ? 'idle' : 'running')
      if (!preview) setAnnouncement('Running the workflow.')
      const refresh = () => queryClient.invalidateQueries({ predicate: (q) => STALE_AFTER_ANALYSIS.has(String(q.queryKey[0])) })
      try {
        const outcome = await runWorkflow(current, liveDeps(campaignId, refresh), {
          workflowId: latest.current.workflowId, preview, signal: controller.signal,
          update: (id, patch) => setStates((all) => {
            const before = all[id] ?? IDLE
            const next = patch(before)
            return next === before ? all : { ...all, [id]: next }
          }),
        })
        if (!preview) {
          setStatus(outcome)
          setAnnouncement({ done: 'The workflow finished.', failed: 'The workflow finished with a problem.', stopped: 'The workflow was stopped.', invalid: 'Fix the problems marked on the workflow first.', running: '' }[outcome])
        }
      } catch (e) {
        if (!preview) {
          setStatus('failed')
          setAnnouncement(e instanceof Error ? e.message : 'The workflow could not run.')
        }
      } finally {
        abort.current = null
        if (preview) setPreviewing(false)
      }
    },
    [campaignId, queryClient],
  )

  // Preview once, when the workflow first appears.
  useEffect(() => {
    if (!doc || previewed.current) return
    previewed.current = true
    void start(true)
  }, [doc, start])

  // Leaving the page stops a run.
  useEffect(() => () => abort.current?.abort(), [])

  return {
    states, status, announcement, previewing,
    running: status === 'running',
    run: useCallback(() => void start(false), [start]),
    stop: useCallback(() => abort.current?.abort(), []),
  }
}
