import { useEffect, useState } from 'react'
import type { ChartResult, ChartSpec } from './charts'
import { fetchChartBatch } from './insights'

type Fetch = (campaignId: string, specs: ChartSpec[]) => Promise<ChartResult[]>
type Pending = { spec: ChartSpec; resolve: (result: ChartResult) => void; reject: (error: unknown) => void }

/**
 * Collects the charts asked for within a moment and sends them as one request (up to `max` at a time). A dashboard
 * with a dozen charts then costs the server one sign-in check and one transaction instead of twelve. Each caller
 * still gets its own promise, so every chart keeps its own loading and error state.
 */
export function createBatcher(fetchBatch: Fetch, wait = 16, max = 12) {
  const queues = new Map<string, Pending[]>()

  function flush(campaignId: string) {
    const queue = queues.get(campaignId) ?? []
    queues.delete(campaignId)
    for (let i = 0; i < queue.length; i += max) {
      const chunk = queue.slice(i, i + max)
      fetchBatch(campaignId, chunk.map((p) => p.spec)).then(
        (results) => chunk.forEach((p, n) => (results[n] ? p.resolve(results[n]) : p.reject(new Error('The server sent back fewer charts than were asked for.')))),
        (error) => chunk.forEach((p) => p.reject(error)),
      )
    }
  }

  return (campaignId: string, spec: ChartSpec) =>
    new Promise<ChartResult>((resolve, reject) => {
      const queue = queues.get(campaignId) ?? []
      queue.push({ spec, resolve, reject })
      queues.set(campaignId, queue)
      if (queue.length === 1) setTimeout(() => flush(campaignId), wait)
    })
}

/** The batcher the dashboard uses. */
export const runChart = createBatcher(fetchChartBatch)

/** A value that follows `value` after it has stayed the same for `ms`: a filter being changed is not asked about on every click. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [shown, setShown] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setShown(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return shown
}
