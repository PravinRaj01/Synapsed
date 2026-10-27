import { useMutation, useQuery } from '@tanstack/react-query'
import { api, unwrap } from './api'
import type { ChartResult, ChartSpec } from './charts'

export function useOpportunityMatrix(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['matrix', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/opportunity-matrix', { params: { path: { campaign_id: campaignId! } } })),
  })
}

export function usePresetCharts(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['presets', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/charts/presets', { params: { path: { campaign_id: campaignId! } } })),
  })
}

/** Turn a plain-language request into a chart. The model only picks from fixed options; the server builds and runs the query. */
export function useChartFromPrompt(campaignId: string) {
  return useMutation({
    mutationFn: (prompt: string) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/charts', { params: { path: { campaign_id: campaignId } }, body: { prompt } })),
  })
}

/** What a filter bar can offer for this campaign: the exact values a chart filter matches on, and the dates it spans. */
export function useFacets(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['facets', campaignId],
    enabled: !!campaignId,
    staleTime: 60_000,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/charts/facets', { params: { path: { campaign_id: campaignId! } } })),
  })
}

/** Run several chart specs in one request (up to 12). The results come back in the order the specs were sent. */
export async function fetchChartBatch(campaignId: string, specs: ChartSpec[]): Promise<ChartResult[]> {
  const { results } = await unwrap(api.POST('/api/v1/campaigns/{campaign_id}/charts/batch', { params: { path: { campaign_id: campaignId } }, body: { specs } }))
  return results
}
