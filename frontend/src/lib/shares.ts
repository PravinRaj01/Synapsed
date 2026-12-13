import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { API_URL, api, unwrap } from './api'
import { ApiError, detailMessage } from './errors'

export type ShareLink = components['schemas']['ShareLinkOut']
export type SharedReport = components['schemas']['SharedReportOut']
export type SharedDashboard = components['schemas']['SharedDashboardOut']
export type ShareKind = ShareLink['kind']
/** What a dashboard link is made from: the dashboard as it is, and each chart's spec as it is shown. */
export type DashboardPayload = { doc: Record<string, unknown>; specs: Record<string, components['schemas']['ChartSpec'] | null> }

/** How long a new link works, in days. The server allows 1 to 90. */
export const LIFETIMES = [1, 7, 30, 90] as const

export function useShareLinks(campaignId: string | null | undefined, kind: ShareKind) {
  return useQuery({
    queryKey: ['share-links', campaignId, kind],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: campaignId! }, query: { kind } } })),
  })
}

export function useCreateShareLink(campaignId: string, kind: ShareKind) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ days, dashboard }: { days: number; dashboard?: DashboardPayload }) =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: campaignId } }, body: { days, kind, ...dashboard } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['share-links', campaignId, kind] }),
  })
}

export function useRevokeShareLink(campaignId: string, kind: ShareKind) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (linkId: string) => unwrap(api.DELETE('/api/v1/campaigns/{campaign_id}/share-links/{link_id}', { params: { path: { campaign_id: campaignId, link_id: linkId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['share-links', campaignId, kind] }),
  })
}

/**
 * A shared report or dashboard, read by someone who is not signed in. It uses a plain request: the signed-in client would
 * look for a token and treat the visitor's lack of one as a session that ended.
 */
export async function fetchShared(token: string): Promise<SharedReport> {
  const response = await fetch(`${API_URL}/api/v1/shared/${encodeURIComponent(token)}`)
  if (response.ok) return response.json()
  const body = await response.json().catch(() => null)
  throw new ApiError(response.status, detailMessage(body, 'The page could not be loaded.'))
}

export function useSharedReport(token: string) {
  return useQuery({
    queryKey: ['shared-report', token],
    queryFn: () => fetchShared(token),
    retry: false, // an invalid link must say so at once; a network failure has a "Try again" button
    staleTime: Infinity, // a frozen copy never changes
  })
}

export type LinkState = 'active' | 'revoked' | 'expired'

export function linkState(link: Pick<ShareLink, 'active' | 'revoked_at'>): LinkState {
  return link.active ? 'active' : link.revoked_at ? 'revoked' : 'expired'
}
