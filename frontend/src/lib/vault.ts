import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'
import { ApiError } from './errors'

export type Segment = components['schemas']['SegmentUsageOut']
export type ThemeRow = components['schemas']['ThemeRowOut']
export type ThemeDetail = components['schemas']['ThemeDetailOut']
export type ResourceDetail = components['schemas']['ResourceDetailOut']
export type ResearchResult = components['schemas']['ResearchResult']

export function useSources(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['sources', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/resources', { params: { query: { campaign_id: campaignId! } } })),
  })
}

export function useSegments(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['segments', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/segments', { params: { path: { campaign_id: campaignId! } } })),
  })
}

export function useThemes(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['themes', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/themes', { params: { path: { campaign_id: campaignId! } } })),
  })
}

export function useThemeDetail(themeId: string | null) {
  return useQuery({
    queryKey: ['theme', themeId],
    enabled: !!themeId,
    queryFn: () => unwrap(api.GET('/api/v1/themes/{theme_id}', { params: { path: { theme_id: themeId! } } })),
  })
}

/** Why a theme ranks where it does: the sums behind its score, severity, sources and the card's confidence. */
export function useThemeBreakdown(themeId: string | null) {
  return useQuery({
    queryKey: ['theme-breakdown', themeId],
    enabled: !!themeId,
    queryFn: () => unwrap(api.GET('/api/v1/themes/{theme_id}/breakdown', { params: { path: { theme_id: themeId! } } })),
  })
}

export function useSourceDetail(resourceId: string | null) {
  return useQuery({
    queryKey: ['source', resourceId],
    enabled: !!resourceId,
    queryFn: () => unwrap(api.GET('/api/v1/resources/{resource_id}', { params: { path: { resource_id: resourceId! } } })),
  })
}

/** Everything that depends on a campaign's sources, refreshed after any change to them. */
export function useRefreshVault() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all(
      ['sources', 'segments', 'themes', 'theme', 'source', 'overview', 'campaigns', 'notifications'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    )
}

/** Just the source list: what a bulk action or an analysis batch refreshes as it goes, before one full refresh at the end. */
export function useRefreshSources() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: ['sources'] })
}

/** One source at a time with no refresh; the hooks below add it, and bulk runs refresh once at the end instead. */
export const sourceActions = {
  approve: (id: string) => unwrap(api.POST('/api/v1/resources/{resource_id}/approve', { params: { path: { resource_id: id } } })),
  reject: (id: string) => unwrap(api.POST('/api/v1/resources/{resource_id}/reject', { params: { path: { resource_id: id } } })),
  reanalyse: (id: string) => unwrap(api.POST('/api/v1/resources/{resource_id}/reanalyse', { params: { path: { resource_id: id } } })),
  restore: (id: string) => unwrap(api.POST('/api/v1/resources/{resource_id}/restore', { params: { path: { resource_id: id } } })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/resources/{resource_id}', { params: { path: { resource_id: id } } })),
}

export function useApprove() {
  const refresh = useRefreshVault()
  return useMutation({ mutationFn: sourceActions.approve, onSettled: () => refresh() })
}

export function useReject() {
  const refresh = useRefreshVault()
  return useMutation({ mutationFn: sourceActions.reject, onSettled: () => refresh() })
}

/** Put a rejected source back to awaiting approval. */
export function useRestore() {
  const refresh = useRefreshVault()
  return useMutation({ mutationFn: sourceActions.restore, onSettled: () => refresh() })
}

/** Delete a source nothing has been read from yet; the server refuses an analysed one. */
export function useDeleteSource() {
  const refresh = useRefreshVault()
  return useMutation({ mutationFn: sourceActions.remove, onSettled: () => refresh() })
}

export function useReanalyse() {
  const refresh = useRefreshVault()
  return useMutation({ mutationFn: sourceActions.reanalyse, onSettled: () => refresh() })
}

export function useUpdateSource() {
  const refresh = useRefreshVault()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; title?: string; segment_id?: string | null }) =>
      unwrap(api.PATCH('/api/v1/resources/{resource_id}', { params: { path: { resource_id: id } }, body })),
    onSettled: () => refresh(),
  })
}

export function useBulkSegment(campaignId: string) {
  const refresh = useRefreshVault()
  return useMutation({
    mutationFn: ({ ids, segmentId }: { ids: string[]; segmentId: string | null }) =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/resources/segment', { params: { path: { campaign_id: campaignId } }, body: { resource_ids: ids, segment_id: segmentId } })),
    onSettled: () => refresh(),
  })
}

/** Where research looks: the open web, Hacker News threads, or a GitHub repository's issues. */
export type Where = 'web' | 'hackernews' | 'github'

export function useResearch(campaignId: string) {
  const refresh = useRefreshVault()
  return useMutation({
    mutationFn: ({ query, segmentId, where = 'web' }: { query: string; segmentId: string | null; where?: Where }) =>
      where === 'web'
        ? unwrap(api.POST('/api/v1/research', { body: { campaign_id: campaignId, query, max_results: 5, segment_id: segmentId } }))
        : unwrap(api.POST('/api/v1/research/community', { body: { campaign_id: campaignId, kind: where, query, max_results: 5, segment_id: segmentId } })),
    onSettled: () => refresh(),
  })
}

export type BulkResult = { done: string[]; failed: { id: string; message: string }[]; stoppedEarly: boolean }

/**
 * Run an action on many sources one after another (approving embeds each one, which takes a few seconds and is
 * rate limited, so they are not sent all at once). A rate limit stops the rest, which are reported as not done.
 */
export async function runForEach(ids: string[], action: (id: string) => Promise<unknown>, onProgress?: (done: number, total: number) => void): Promise<BulkResult> {
  const result: BulkResult = { done: [], failed: [], stoppedEarly: false }
  for (const [i, id] of ids.entries()) {
    try {
      await action(id)
      result.done.push(id)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Something went wrong.'
      result.failed.push({ id, message })
      if (e instanceof ApiError && e.status === 429) {
        result.stoppedEarly = true
        for (const rest of ids.slice(i + 1)) result.failed.push({ id: rest, message: 'Not tried: ' + message })
        break
      }
    }
    onProgress?.(i + 1, ids.length)
  }
  return result
}

/**
 * runForEach for the Vault: the source list refreshes after each source, so its status changes as you watch, and the
 * rest (themes, overview, notifications...) once at the end instead of after every source.
 */
export function useBulkSources() {
  const refresh = useRefreshVault()
  const refreshSources = useRefreshSources()
  return async (ids: string[], action: (id: string) => Promise<unknown>, onProgress?: (done: number, total: number) => void) => {
    try {
      return await runForEach(ids, async (id) => { await action(id); void refreshSources() }, onProgress)
    } finally {
      await refresh()
    }
  }
}
