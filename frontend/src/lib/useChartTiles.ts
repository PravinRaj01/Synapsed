import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { runChart } from './chartBatcher'
import type { ChartResult, ChartSpec } from './charts'
import { specKey } from './dashboard'

export type TileQuery = UseQueryResult<ChartResult, Error>
export const chartKey = (campaignId: string, spec: ChartSpec) => ['chart', campaignId, specKey(spec)] as const

/**
 * The data for each chart tile: one query per distinct spec, cached by what the spec means, so a chart whose spec did not
 * change is not asked for again. They go to the server together as one batched request. A tile with no spec (nothing can match
 * its filters) makes no request.
 */
export function useChartTiles(campaignId: string, tiles: { id: string; spec: ChartSpec | null }[]): Record<string, TileQuery> {
  // Tiles that mean the same chart (the same spec) share one query: asked once, and the cache is not given a key twice.
  const unique = new Map<string, ChartSpec>()
  for (const t of tiles) if (t.spec && !unique.has(specKey(t.spec))) unique.set(specKey(t.spec), t.spec)
  const keys = [...unique.keys()]
  const queries = useQueries({
    queries: keys.map((k) => ({ queryKey: chartKey(campaignId, unique.get(k)!), staleTime: 5 * 60_000, queryFn: () => runChart(campaignId, unique.get(k)!) })),
  })
  const idle = { data: undefined, isError: false, isPending: false } as unknown as TileQuery // a tile with nothing to ask
  return Object.fromEntries(tiles.map((t) => [t.id, t.spec ? (queries[keys.indexOf(specKey(t.spec))] as TileQuery) : idle]))
}
