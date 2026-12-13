import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { runAnalysis, type AnalysisOutcome } from './analysis'
import { useRefreshSources, useRefreshVault } from './vault'
import { applyTrace, type Step } from './vaultLogic'

/**
 * One analysis run and everything the Analysis panel shows about it. `start()` reads every waiting source; `start({ resourceIds })`
 * reads only those (the ones ticked in the Vault). `total` is the number of sources the run set out to read.
 */
export function useAnalysisRun(campaignId: string) {
  const refresh = useRefreshVault()
  const refreshSources = useRefreshSources()
  const [running, setRunning] = useState(false)
  const [scoped, setScoped] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [batch, setBatch] = useState(0)
  const [total, setTotal] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const [outcome, setOutcome] = useState<AnalysisOutcome | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [following, setFollowing] = useState(false) // the connection dropped; the batch is followed through its record
  const controller = useRef<AbortController | null>(null)
  const currentBatch = useRef(0)

  async function start(job: { total: number; resourceIds?: string[] }) {
    if (running) return
    controller.current = new AbortController()
    setRunning(true)
    setScoped(!!job.resourceIds)
    setSteps([])
    setOutcome(null)
    setError(null)
    setFollowing(false)
    setBatch(1)
    setTotal(job.total)
    setRemaining(job.total)
    currentBatch.current = 1
    try {
      const result = await runAnalysis(
        campaignId,
        {
          onTrace: (event, b) => {
            setBatch(b)
            const fresh = b !== currentBatch.current // a new batch starts its steps from the top
            currentBatch.current = b
            setSteps((prev) => applyTrace(fresh ? [] : prev, event))
          },
          onBatch: (summary) => {
            setFollowing(false)
            setRemaining(summary.remaining)
            void refreshSources() // which sources were read; everything else refreshes once the run ends
          },
          onFollow: () => setFollowing(true),
        },
        controller.current.signal,
        undefined,
        job.resourceIds ? { resourceIds: job.resourceIds } : {},
      )
      setOutcome(result)
      if (result.summary.insights > 0) toast.success(`Found ${result.summary.insights} pain points.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The analysis failed.')
    } finally {
      setRunning(false)
      setFollowing(false)
      await refresh()
    }
  }

  return { running, following, scoped, steps, batch, total, remaining, outcome, error, start, stop: () => controller.current?.abort() }
}

export type AnalysisRun = ReturnType<typeof useAnalysisRun>
