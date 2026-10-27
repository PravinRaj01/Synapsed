import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'
import { ApiError, messageFor, retryAfterSeconds } from './errors'

export type Canvas = components['schemas']['CanvasOut']
export type CanvasSummary = components['schemas']['CanvasSummary']
export type CanvasKind = CanvasSummary['kind']
export type WorkflowDoc = components['schemas']['WorkflowDoc']
export type DashboardDoc = components['schemas']['DashboardDoc']

/** Someone else saved a newer version since this one was opened. Carries what the server now has. */
export class CanvasConflict extends ApiError {
  readonly currentVersion: number
  readonly updatedAt: string
  readonly updatedBy: string | null

  constructor(message: string, currentVersion: number, updatedAt: string, updatedBy: string | null) {
    super(409, message)
    this.name = 'CanvasConflict'
    this.currentVersion = currentVersion
    this.updatedAt = updatedAt
    this.updatedBy = updatedBy
  }
}

export function useCanvases(campaignId: string | null | undefined, kind: CanvasKind) {
  return useQuery({
    queryKey: ['canvases', campaignId, kind],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/canvases', { params: { path: { campaign_id: campaignId! }, query: { kind } } })),
  })
}

/**
 * One saved canvas. It is not refetched in the background on purpose: a newer version from someone else must not slip
 * in unnoticed, or the next autosave would build on it and overwrite their work. Reload only when the person chooses to.
 */
export function useCanvas(id: string | null | undefined) {
  return useQuery({
    queryKey: ['canvas', id],
    enabled: !!id,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: () => unwrap(api.GET('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: id! } } })),
  })
}

export function useCreateCanvas(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { kind: CanvasKind; name: string; doc: WorkflowDoc | DashboardDoc }) =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/canvases', { params: { path: { campaign_id: campaignId } }, body: { ...body, doc: body.doc as unknown as Record<string, unknown> } })),
    onSuccess: (canvas) => {
      queryClient.setQueryData(['canvas', canvas.id], canvas)
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
    },
  })
}

export function useDeleteCanvas(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrapEmpty(api.DELETE('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: id } } })),
    onSuccess: (_none, id) => {
      queryClient.removeQueries({ queryKey: ['canvas', id] })
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
    },
  })
}

/** Save a new version. Throws CanvasConflict when someone else saved first, or an ApiError with a readable message. */
export async function saveCanvas(id: string, body: { doc: WorkflowDoc | DashboardDoc; version: number; name?: string | null }): Promise<Canvas> {
  const { data, error, response } = await api.PUT('/api/v1/canvases/{canvas_id}', {
    params: { path: { canvas_id: id } },
    body: { ...body, doc: body.doc as unknown as Record<string, unknown> },
  })
  if (response.ok && error === undefined) return data as Canvas
  const conflict = error as { detail?: string; current_version?: number; updated_at?: string; updated_by?: string | null } | undefined
  if (response.status === 409 && typeof conflict?.current_version === 'number') {
    throw new CanvasConflict(conflict.detail ?? 'Someone else saved this since you opened it.', conflict.current_version, conflict.updated_at ?? '', conflict.updated_by ?? null)
  }
  const retryAfter = retryAfterSeconds(response.headers.get('retry-after'))
  throw new ApiError(response.status, messageFor(response.status, error, retryAfter), retryAfter)
}

// ---------------------------------------------------------------- autosave

/**
 * A document as text, the same for documents that mean the same: keys in a fixed order, and nothing, null and an empty
 * list treated alike. The server fills in defaults and writes keys in its own order, so comparing plain JSON would see a
 * change after every save and save again, for ever.
 */
export function stableKey(value: unknown): string {
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(clean)
    if (v && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>)
        .map(([k, x]) => [k, clean(x)] as const)
        .filter(([, x]) => x !== null && x !== undefined && !(Array.isArray(x) && x.length === 0))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      return Object.fromEntries(entries)
    }
    return v
  }
  return JSON.stringify(clean(value))
}

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'conflict' | 'error' | 'readonly'
type Saved<T> = { doc: T; version: number }

type AutosaveOptions<T> = {
  id: string | null | undefined
  /** What the server has: the last version loaded or saved. */
  saved: Saved<T> | undefined
  /** What is on screen. */
  doc: T | undefined
  /** False for someone who may look but not save (a researcher or viewer). */
  enabled: boolean
  save: (doc: T, version: number) => Promise<Saved<T>>
  onSaved?: (saved: Saved<T>) => void
  /** Load the other person's version (the caller refetches, and puts the result on screen). */
  onReload?: () => void
  delay?: number
  /** How to tell whether two documents are the same (default: stableKey). */
  keyOf?: (doc: T) => string
}

/**
 * Keeps a canvas saved as it is edited. A change is saved once the person pauses (not on every drag frame); only one
 * save is in flight at a time and the latest document wins; an unchanged document is never sent. If someone else saved
 * first the saving stops and asks: keep mine (save over theirs) or load theirs.
 */
export function useAutosave<T>(options: AutosaveOptions<T>) {
  const { id, saved, doc, enabled, delay = 1500, keyOf = stableKey } = options
  const latest = useRef(options)
  latest.current = options
  const base = useRef({ version: 0, json: '' })
  const busy = useRef(false)
  const again = useRef(false)
  const blocked = useRef(false) // a conflict nobody has resolved yet
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [status, setStatus] = useState<SaveStatus>('saved')
  const [problem, setProblem] = useState<string | null>(null)
  const [conflict, setConflict] = useState<CanvasConflict | null>(null)

  const json = useMemo(() => (doc === undefined ? '' : keyOf(doc)), [doc, keyOf])

  // Take on what the server has whenever it loads or changes (never from a background refetch: see useCanvas).
  useEffect(() => {
    if (saved) base.current = { version: saved.version, json: keyOf(saved.doc) }
  }, [id, saved, keyOf])

  async function run(): Promise<void> {
    clearTimeout(timer.current)
    const { doc: current, id: canvasId, save, onSaved, enabled: allowed } = latest.current
    if (!allowed || !canvasId || current === undefined || blocked.current) return
    const sent = latest.current.keyOf ? latest.current.keyOf(current) : stableKey(current)
    if (sent === base.current.json) return setStatus('saved')
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    setStatus('saving')
    setProblem(null)
    try {
      const result = await save(current, base.current.version)
      base.current = { version: result.version, json: sent }
      onSaved?.(result)
      setStatus('saved')
    } catch (error) {
      if (error instanceof CanvasConflict) {
        blocked.current = true
        setConflict(error)
        setStatus('conflict')
      } else {
        setProblem(error instanceof Error ? error.message : 'It could not be saved.')
        setStatus('error')
      }
    } finally {
      busy.current = false
    }
    if (again.current && !blocked.current) {
      again.current = false
      void runRef.current()
    }
  }
  const runRef = useRef(run)
  runRef.current = run

  // A change schedules a save for when the person pauses.
  useEffect(() => {
    if (!enabled || !id || doc === undefined || blocked.current) return
    if (json === base.current.json) {
      setStatus((s) => (s === 'dirty' ? 'saved' : s)) // changed back to what is saved: nothing is waiting any more
      return
    }
    setStatus((s) => (s === 'saving' ? s : 'dirty'))
    timer.current = setTimeout(() => void runRef.current(), delay)
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `doc` is covered by `json`
  }, [json, enabled, id, delay])

  // Save at once when the tab is hidden, and when the editor goes away.
  useEffect(() => {
    const hidden = () => document.visibilityState === 'hidden' && void runRef.current()
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      void runRef.current()
    }
  }, [])

  /** Save over the other person's version. */
  const keepMine = useCallback(() => {
    if (!conflict) return
    base.current.version = conflict.currentVersion
    blocked.current = false
    setConflict(null)
    void runRef.current()
  }, [conflict])

  /** Drop what is on screen for their version. */
  const loadTheirs = useCallback(() => {
    blocked.current = false
    setConflict(null)
    setStatus('saved')
    latest.current.onReload?.()
  }, [])

  const flush = useCallback(() => runRef.current(), [])

  return { status: enabled ? status : ('readonly' as SaveStatus), problem, conflict, flush, keepMine, loadTheirs }
}
