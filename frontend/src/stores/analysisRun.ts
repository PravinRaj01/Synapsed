import { toast } from 'sonner'
import { create } from 'zustand'
import { runAnalysis, type AnalysisOutcome } from '@/lib/analysis'
import { applyTrace, type Step } from '@/lib/vaultLogic'

/** Everything the Analysis section shows about one campaign's run. `total` is the number of sources it set out to read. */
export type RunView = {
  running: boolean
  following: boolean // the connection dropped; the batch is followed through its record
  scoped: boolean
  steps: Step[]
  batch: number
  total: number
  remaining: number
  outcome: AnalysisOutcome | null
  error: string | null
}

export const IDLE: RunView = { running: false, following: false, scoped: false, steps: [], batch: 0, total: 0, remaining: 0, outcome: null, error: null }

/** What to read: some sources, or every waiting one; `resume` follows a run the server already has going. */
export type RunJob = { total: number; resourceIds?: string[]; resume?: string }
/** The page's query refreshes: the source list after each batch, everything once the run ends. */
export type RunRefresh = { refresh: () => Promise<unknown>; refreshSources: () => Promise<unknown> }

type State = {
  runs: Record<string, RunView>
  start: (campaignId: string, job: RunJob, refresh: RunRefresh) => Promise<void>
  stop: (campaignId: string) => void
}

const controllers = new Map<string, AbortController>()

/**
 * Analysis runs, one per campaign, kept outside any page: leaving the Vault does not stop a run or lose what it has
 * shown, and the sidebar can tell from any page that one is going.
 */
export const useAnalysisRuns = create<State>()((set, get) => {
  const patch = (campaignId: string, change: Partial<RunView> | ((run: RunView) => Partial<RunView>)) =>
    set((s) => {
      const run = s.runs[campaignId] ?? IDLE
      return { runs: { ...s.runs, [campaignId]: { ...run, ...(typeof change === 'function' ? change(run) : change) } } }
    })

  return {
    runs: {},

    async start(campaignId, job, { refresh, refreshSources }) {
      if (!campaignId || get().runs[campaignId]?.running) return
      const controller = new AbortController()
      controllers.set(campaignId, controller)
      let current = 1
      set((s) => ({ runs: { ...s.runs, [campaignId]: { ...IDLE, running: true, scoped: !!job.resourceIds, batch: 1, total: job.total, remaining: job.total } } }))
      try {
        const result = await runAnalysis(
          campaignId,
          {
            onTrace: (event, b) => {
              const fresh = b !== current // a new batch starts its steps from the top
              current = b
              patch(campaignId, (run) => ({ batch: b, steps: applyTrace(fresh ? [] : run.steps, event) }))
            },
            onBatch: (summary) => {
              patch(campaignId, { following: false, remaining: summary.remaining })
              void refreshSources() // which sources were read; everything else refreshes once the run ends
            },
            onFollow: () => patch(campaignId, { following: true }),
          },
          controller.signal,
          undefined,
          { ...(job.resourceIds ? { resourceIds: job.resourceIds } : {}), ...(job.resume ? { resume: job.resume } : {}) },
        )
        patch(campaignId, { outcome: result })
        if (result.summary.insights > 0) toast.success(`Found ${result.summary.insights} pain points.`)
      } catch (e) {
        patch(campaignId, { error: e instanceof Error ? e.message : 'The analysis failed.' })
      } finally {
        controllers.delete(campaignId)
        patch(campaignId, { running: false, following: false })
        await refresh()
      }
    },

    stop: (campaignId) => controllers.get(campaignId)?.abort(),
  }
})

/** Whether any campaign has an analysis going: the sidebar's sign that work is under way. */
export const useAnalysing = () => useAnalysisRuns((s) => Object.values(s.runs).some((run) => run.running))
