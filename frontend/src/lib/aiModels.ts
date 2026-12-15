import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'

export type ModelSettings = components['schemas']['ModelSettingsOut']
export type ModelSettingsIn = components['schemas']['ModelSettingsIn']
export type ConnectionTest = components['schemas']['TestOut']
export type Check = components['schemas']['CheckOut']

const key = (workspaceId: string | null) => ['ai-models', workspaceId]
const path = (workspaceId: string) => ({ params: { path: { workspace_id: workspaceId } } })

/** Which models the workspace uses, and how far a re-embed has got. */
export function useAiModels(workspaceId: string | null) {
  return useQuery({
    queryKey: key(workspaceId),
    enabled: !!workspaceId,
    queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/models', path(workspaceId!))),
  })
}

/** Try an endpoint with a few small calls. Saves nothing. */
export function useTestAiModels(workspaceId: string) {
  return useMutation({
    mutationFn: (body: ModelSettingsIn) => unwrap(api.POST('/api/v1/workspaces/{workspace_id}/models/test', { ...path(workspaceId), body })),
  })
}

function useSettingsMutation<T>(workspaceId: string, call: (input: T) => Promise<ModelSettings>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: call,
    onSuccess: (settings) => queryClient.setQueryData(key(workspaceId), settings),
    // A refused change or a failed re-embed step can leave the server in a new state ('failed', with the reason): show it.
    onError: () => queryClient.invalidateQueries({ queryKey: key(workspaceId) }),
  })
}

/** Test again on the server, then use the endpoint for everything in the workspace. */
export function useUseOwnModels(workspaceId: string) {
  return useSettingsMutation(workspaceId, (body: ModelSettingsIn) => unwrap(api.PUT('/api/v1/workspaces/{workspace_id}/models', { ...path(workspaceId), body })))
}

/** Back to the shared models; the stored key is deleted. */
export function useUseSharedModels(workspaceId: string) {
  return useSettingsMutation(workspaceId, () => unwrap(api.DELETE('/api/v1/workspaces/{workspace_id}/models', path(workspaceId))))
}

/** One re-embed step (about 40 seconds on the server). Call again while the state is 'running'. Any member may. */
export function useContinueReembed(workspaceId: string) {
  return useSettingsMutation(workspaceId, () => unwrap(api.POST('/api/v1/workspaces/{workspace_id}/models/reembed', path(workspaceId))))
}

export const percentDone = (s: Pick<ModelSettings, 'reembed_done' | 'reembed_total'>) =>
  s.reembed_total ? Math.min(100, Math.floor(((s.reembed_done ?? 0) * 100) / s.reembed_total)) : 0

/** How long to wait when another browser is running the current step, before asking again. */
export const BUSY_WAIT_MS = 15_000

/**
 * While the workspace's sources are being re-read, ask for the next step as soon as the last one ends (#341).
 * Any member's open page does this, so the people waiting on chat and search keep it moving. Each step comes back with
 * the progress. When another page holds the step, wait a while instead of asking again at once; after an error, stop
 * (the app-wide toast says why) until the page opens again or an owner continues by hand.
 */
export function useKeepReembedMoving(workspaceId: string, settings: Pick<ModelSettings, 'reembed_state'> | undefined) {
  const step = useContinueReembed(workspaceId)
  const { mutate, isPending, isError, submittedAt, data } = step
  const running = settings?.reembed_state === 'running'
  const busy = !!data?.reembed_busy
  // `submittedAt` changes with every step, so the next one is asked for even if no render showed the last one pending.
  useEffect(() => {
    if (!running || isPending || isError) return
    if (!busy) {
      mutate()
      return
    }
    const later = setTimeout(() => mutate(), BUSY_WAIT_MS)
    return () => clearTimeout(later)
  }, [running, isPending, isError, busy, submittedAt, mutate])
  return step
}
