import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { API_URL, api, unwrap } from './api'
import { ApiError, detailMessage } from './errors'

export type ShareLink = components['schemas']['ShareLinkOut']
export type SharedReport = components['schemas']['SharedReportOut']

/** How long a new link works, in days. The server allows 1 to 90. */
export const LIFETIMES = [7, 30, 90] as const

export function useShareLinks(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['share-links', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: campaignId! } } })),
  })
}

export function useCreateShareLink(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (days: number) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: campaignId } }, body: { days } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['share-links', campaignId] }),
  })
}

export function useRevokeShareLink(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (linkId: string) => unwrap(api.DELETE('/api/v1/campaigns/{campaign_id}/share-links/{link_id}', { params: { path: { campaign_id: campaignId, link_id: linkId } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['share-links', campaignId] }),
  })
}

/**
 * A shared report, read by someone who is not signed in. It uses a plain request: the signed-in client would look for
 * a token and treat the visitor's lack of one as a session that ended.
 */
export async function fetchShared(token: string): Promise<SharedReport> {
  const response = await fetch(`${API_URL}/api/v1/shared/${encodeURIComponent(token)}`)
  if (response.ok) return response.json()
  const body = await response.json().catch(() => null)
  throw new ApiError(response.status, detailMessage(body, 'The report could not be loaded.'))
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
