import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'
import { downloadText } from './download'
import { fileSlug } from './report'
import { useCampaign } from '@/stores/campaign'
import type { Campaign } from './campaigns'
import type { ProfileValues } from './onboarding'

type WorkspacePatch = components['schemas']['WorkspacePatch']
type CampaignPatch = components['schemas']['CampaignPatch']
type SegmentPatch = components['schemas']['SegmentPatch']
type SegmentIn = components['schemas']['SegmentIn']

/** The profile fields that differ from what is saved, in the shape the API takes; null when nothing changed. A cleared optional field is sent as null. */
export function profilePatch(saved: { company: string; industry: string; domain: string | null; target_audience: string | null; owner_role: string | null }, edit: ProfileValues): WorkspacePatch | null {
  const patch: WorkspacePatch = {}
  if (edit.company !== saved.company) patch.company = edit.company
  if (edit.industry !== saved.industry) patch.industry = edit.industry
  if (edit.domain !== (saved.domain ?? '')) patch.domain = edit.domain || null
  if (edit.targetAudience !== (saved.target_audience ?? '')) patch.target_audience = edit.targetAudience || null
  if (edit.ownerRole !== (saved.owner_role ?? '')) patch.owner_role = edit.ownerRole || null
  return Object.keys(patch).length ? patch : null
}

/** The campaign fields that differ from what is saved; null when nothing changed. */
export function campaignPatch(saved: { name: string; goal: string | null }, edit: { name: string; goal: string }): CampaignPatch | null {
  const patch: CampaignPatch = {}
  if (edit.name !== saved.name) patch.name = edit.name
  if (edit.goal !== (saved.goal ?? '')) patch.goal = edit.goal || null
  return Object.keys(patch).length ? patch : null
}

function useRefresh() {
  const queryClient = useQueryClient()
  return () => Promise.all(['workspaces', 'campaigns', 'overview', 'segments', 'themes', 'theme', 'theme-breakdown', 'roadmap', 'matrix', 'presets'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
}

export function useUpdateWorkspace(workspaceId: string) {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (patch: WorkspacePatch) => unwrap(api.PATCH('/api/v1/workspaces/{workspace_id}', { params: { path: { workspace_id: workspaceId } }, body: patch })),
    onSuccess: refresh,
  })
}

export function useUpdateCampaign(campaignId: string) {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (patch: CampaignPatch) => unwrap(api.PATCH('/api/v1/campaigns/{campaign_id}', { params: { path: { campaign_id: campaignId } }, body: patch })),
    onSuccess: refresh,
  })
}

export function useCreateSegment(campaignId: string) {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (segment: SegmentIn) => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/segments', { params: { path: { campaign_id: campaignId } }, body: segment })),
    onSuccess: refresh,
  })
}

export function useUpdateSegment() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: SegmentPatch }) => unwrap(api.PATCH('/api/v1/segments/{segment_id}', { params: { path: { segment_id: id } }, body: patch })),
    onSuccess: refresh,
  })
}

export function useDeleteSegment() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (id: string) => unwrapEmpty(api.DELETE('/api/v1/segments/{segment_id}', { params: { path: { segment_id: id } } })),
    onSuccess: refresh,
  })
}

/** Save a copy of the campaign's results as a JSON file (the server builds it: themes, pain points with their quotes, roadmap, PRDs). */
export async function downloadCampaignExport(campaignId: string, name: string): Promise<void> {
  const data = await unwrap(api.GET('/api/v1/campaigns/{campaign_id}/export', { params: { path: { campaign_id: campaignId } } }))
  downloadText(`${fileSlug(name, 'campaign')}-export.json`, JSON.stringify(data, null, 2), 'application/json')
}

/**
 * Delete the campaign with everything in it. The campaign leaves the list at once and the one in view moves to another,
 * so no page asks for data that is already gone; then the lists are fetched again.
 */
export function useDeleteCampaign(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrapEmpty(api.DELETE('/api/v1/campaigns/{campaign_id}', { params: { path: { campaign_id: campaignId } } })),
    onSuccess: async () => {
      const left = (queryClient.getQueryData<Campaign[]>(['campaigns']) ?? []).filter((c) => c.id !== campaignId)
      queryClient.setQueryData(['campaigns'], left)
      useCampaign.getState().setCampaign(left[0]?.id ?? null)
      for (const key of ['overview', 'segments', 'themes', 'theme', 'theme-breakdown', 'roadmap', 'matrix', 'presets', 'canvases', 'canvas', 'share-links', 'notifications']) queryClient.removeQueries({ queryKey: [key] })
      await Promise.all(['campaigns', 'workspaces'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
    },
  })
}
