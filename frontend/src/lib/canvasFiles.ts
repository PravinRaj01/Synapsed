import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'
import type { CanvasKind } from './canvases'
import { downloadText } from './download'
import { fileSlug } from './report'

export type ImportResult = components['schemas']['ImportOut']

/** The file extension for each kind: a workflow is a .synfl file, a dashboard a .synds file. */
export const EXTENSION: Record<CanvasKind, string> = { workflow: '.synfl', dashboard: '.synds' }
const FORMAT: Record<string, CanvasKind> = { 'synapsed.workflow': 'workflow', 'synapsed.dashboard': 'dashboard' }
const MAX_BYTES = 256 * 1024

/** What the person is told about a file before it is imported. */
export type FilePreview = { kind: CanvasKind; name: string; exportedAt: string | null; items: number; file: Record<string, unknown>; fileName: string }

/** Download a canvas as a file someone else can import. */
export async function exportCanvas(canvasId: string, kind: CanvasKind, fallbackName: string): Promise<string> {
  const file = await unwrap(api.GET('/api/v1/canvases/{canvas_id}/export', { params: { path: { canvas_id: canvasId } } }))
  const filename = `${fileSlug(file.name || fallbackName, kind)}${EXTENSION[kind]}`
  downloadText(filename, JSON.stringify(file, null, 2), 'application/json')
  return filename
}

/** Read a chosen file and check it looks like one of ours. Throws an Error with a sentence the person can act on. */
export async function readCanvasFile(file: File): Promise<FilePreview> {
  if (!/\.(synfl|synds)$/i.test(file.name)) throw new Error('Choose a .synfl (workflow) or .synds (dashboard) file.')
  if (file.size > MAX_BYTES) throw new Error(`This file is too large (the limit is ${MAX_BYTES / 1024} KB).`)
  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    throw new Error('This file could not be read. It may be damaged.')
  }
  const raw = parsed as Record<string, unknown> | null
  const kind = raw && typeof raw.format === 'string' ? FORMAT[raw.format] : undefined
  if (!raw || !kind) throw new Error('This is not a Synapsed workflow or dashboard file.')
  if (!file.name.toLowerCase().endsWith(EXTENSION[kind])) throw new Error(`This file holds a ${kind}, but its name ends differently. Rename it to end in ${EXTENSION[kind]}.`)
  const doc = raw.doc as { nodes?: unknown[]; tiles?: unknown[] } | undefined
  return {
    kind,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : file.name.replace(/\.[^.]+$/, ''),
    exportedAt: typeof raw.exported_at === 'string' ? raw.exported_at : null,
    items: (doc?.nodes ?? doc?.tiles ?? []).length,
    file: raw,
    fileName: file.name,
  }
}

/** Add a file's workflow or dashboard to a campaign as a new canvas. The result says what matched and what was left out. */
export function useImportCanvas(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { file: Record<string, unknown>; name?: string; fileName?: string }) =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/canvases/import', {
        params: { path: { campaign_id: campaignId } },
        body: { file: input.file, name: input.name || null, file_name: input.fileName ?? null },
      })),
    onSuccess: (result) => {
      queryClient.setQueryData(['canvas', result.canvas.id], result.canvas)
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
    },
  })
}
