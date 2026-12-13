import { useEffect } from 'react'
import { IDLE, useAnalysisRuns, type RunJob } from '@/stores/analysisRun'
import { findLiveRun } from './analysis'
import { useRefreshSources, useRefreshVault } from './vault'

/**
 * One campaign's analysis run and everything the Analysis section shows about it. `start()` reads every waiting source;
 * `start({ resourceIds })` reads only those (the ones ticked in the Vault). The run lives in a store, not in the page, so
 * it carries on and keeps its progress while another page is open. When the page opens and the server already has a run
 * going for the campaign (started before a reload, or in another tab), it is picked up and followed.
 */
export function useAnalysisRun(campaignId: string) {
  const refresh = useRefreshVault()
  const refreshSources = useRefreshSources()
  const run = useAnalysisRuns((s) => s.runs[campaignId]) ?? IDLE
  const startRun = useAnalysisRuns((s) => s.start)
  const stopRun = useAnalysisRuns((s) => s.stop)

  useEffect(() => {
    if (!campaignId || useAnalysisRuns.getState().runs[campaignId]?.running) return
    let cancelled = false
    findLiveRun(campaignId)
      .then((live) => {
        if (live && !cancelled) void startRun(campaignId, { total: live.total, resourceIds: live.resourceIds, resume: live.runId }, { refresh, refreshSources })
      })
      .catch(() => {}) // nothing to pick up; the section stays as it is
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page opens or the campaign changes; the refresh functions are new each render
  }, [campaignId, startRun])

  return {
    ...run,
    start: (job: RunJob) => startRun(campaignId, job, { refresh, refreshSources }),
    stop: () => stopRun(campaignId),
  }
}

export type AnalysisRun = ReturnType<typeof useAnalysisRun>
