import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'
import { saveCanvas, type Canvas } from './canvases'

export type VersionSummary = components['schemas']['VersionSummary']

const listKey = (canvasId: string | null | undefined) => ['canvas-versions', canvasId]

/** A canvas's saved versions, newest first. Only fetched while the versions drawer is open. */
export function useVersions(canvasId: string | null | undefined, open: boolean) {
  return useQuery({
    queryKey: listKey(canvasId),
    enabled: !!canvasId && open,
    queryFn: () => unwrap(api.GET('/api/v1/canvases/{canvas_id}/versions', { params: { path: { canvas_id: canvasId! } } })),
  })
}

/**
 * Keep the canvas as it is now. Nothing is added when it equals the latest version, or, for a copy the app takes by itself
 * (`automatic`), when it equals any kept version.
 */
export async function keepVersion(canvasId: string, label: string, automatic = false) {
  return unwrap(api.POST('/api/v1/canvases/{canvas_id}/versions', { params: { path: { canvas_id: canvasId } }, body: { label, automatic } }))
}

export function useKeepVersion(canvasId: string | null | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (label: string) => keepVersion(canvasId!, label),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey(canvasId) }),
  })
}

/**
 * Go back to an earlier version. The server keeps what was there as "Before restoring vN" (unless it is already a kept
 * version) and returns the canvas as it now is.
 */
export function useRestoreVersion(canvasId: string | null | undefined, campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (number: number) => unwrap(api.POST('/api/v1/canvases/{canvas_id}/versions/{number}/restore', { params: { path: { canvas_id: canvasId!, number } } })),
    onSuccess: (canvas) => {
      queryClient.setQueryData(['canvas', canvas.id], canvas)
      queryClient.invalidateQueries({ queryKey: listKey(canvasId) })
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
    },
  })
}

/** A copy of the canvas under a new name. */
export function useDuplicateCanvas(canvasId: string | null | undefined, campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => unwrap(api.POST('/api/v1/canvases/{canvas_id}/duplicate', { params: { path: { canvas_id: canvasId! } }, body: { name } })),
    onSuccess: (copy) => {
      queryClient.setQueryData(['canvas', copy.id], copy)
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
    },
  })
}

/**
 * Rename a canvas. The server wants the document with the new name, so it is sent as the cache has it (the editor saves
 * first). The renamed canvas goes back into the cache, which is also how the editor learns the new version number.
 */
export function useRenameCanvas(canvasId: string | null | undefined, campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (name: string): Promise<Canvas> => {
      const current =
        queryClient.getQueryData<Canvas>(['canvas', canvasId]) ??
        (await unwrap(api.GET('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: canvasId! } } })))
      return saveCanvas(current.id, { doc: current.doc, version: current.version, name })
    },
    onSuccess: (canvas) => {
      queryClient.setQueryData(['canvas', canvas.id], canvas)
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
    },
  })
}
