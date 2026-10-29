import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'
import type { DashboardDoc } from './canvases'

export type MyLayout = components['schemas']['MyLayoutOut']

const key = (campaignId: string) => ['my-dashboard', campaignId]

/** The Studio arrangement this person saved for themselves in a campaign, if any. */
export function useMyLayout(campaignId: string) {
  return useQuery({
    queryKey: key(campaignId),
    staleTime: Infinity, // only this person changes it, and only from here
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: campaignId } } })),
  })
}

export function useSaveMyLayout(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (doc: DashboardDoc) =>
      unwrap(api.PUT('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: campaignId } }, body: { doc: doc as unknown as Record<string, unknown> } })),
    onSuccess: (saved) => queryClient.setQueryData(key(campaignId), saved),
  })
}

export function useResetMyLayout(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrapEmpty(api.DELETE('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: campaignId } } })),
    onSuccess: () => queryClient.setQueryData<MyLayout>(key(campaignId), { doc: null, updated_at: null }),
  })
}
