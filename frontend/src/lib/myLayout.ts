import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'
import type { DashboardDoc } from './canvases'

export type MyLayout = components['schemas']['MyLayoutOut']

const key = (campaignId: string, canvasId: string | null | undefined) => ['my-dashboard', campaignId, canvasId ?? 'none']

/**
 * The Studio arrangement this person saved for themselves for one dashboard, if any. While the campaign has no saved
 * dashboard there is no id to ask about, and the older per-campaign route answers instead. `ready` holds the request
 * back until the dashboard list has loaded, so the id is known.
 */
export function useMyLayout(campaignId: string, canvasId: string | null | undefined, ready = true) {
  return useQuery({
    queryKey: key(campaignId, canvasId),
    enabled: ready,
    placeholderData: (previous) => previous, // the first save of an unsaved dashboard gives it an id: keep what was shown while the new key loads
    staleTime: Infinity, // only this person changes it, and only from here
    queryFn: () =>
      canvasId
        ? unwrap(api.GET('/api/v1/canvases/{canvas_id}/my-layout', { params: { path: { canvas_id: canvasId } } }))
        : unwrap(api.GET('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: campaignId } } })),
  })
}

export function useSaveMyLayout(campaignId: string, canvasId: string | null | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (doc: DashboardDoc) => {
      const body = { doc: doc as unknown as Record<string, unknown> }
      return canvasId
        ? unwrap(api.PUT('/api/v1/canvases/{canvas_id}/my-layout', { params: { path: { canvas_id: canvasId } }, body }))
        : unwrap(api.PUT('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: campaignId } }, body }))
    },
    onSuccess: (saved) => queryClient.setQueryData(key(campaignId, canvasId), saved),
  })
}

export function useResetMyLayout(campaignId: string, canvasId: string | null | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      canvasId
        ? unwrapEmpty(api.DELETE('/api/v1/canvases/{canvas_id}/my-layout', { params: { path: { canvas_id: canvasId } } }))
        : unwrapEmpty(api.DELETE('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: campaignId } } })),
    onSuccess: () => queryClient.setQueryData<MyLayout>(key(campaignId, canvasId), { doc: null, updated_at: null }),
  })
}
