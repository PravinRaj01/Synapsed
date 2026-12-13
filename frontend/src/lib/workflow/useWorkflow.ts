import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pickCanvas } from '../activeCanvas'
import { keepVersion } from '../canvasVersions'
import { saveCanvas, stableKey, useAutosave, useCanvas, useCanvases, useCreateCanvas, type Canvas, type SaveStatus, type WorkflowDoc } from '../canvases'
import { useCanManage } from '../workspaces'
import { validate } from './compile'
import { toDoc, type Doc } from './registry'
import { STARTER } from './starter'

const MAIN = 'Main' // the campaign's workflow; a manager's first change creates it
const FIRST_SAVE_AFTER = 1500

/**
 * A campaign's workflow: the saved one (or the starter until a manager changes it), edits to it, and saving. Owners and
 * PMs save as they go; everyone else can look and open a node's settings, but nothing can be changed.
 */
export function useWorkflow(campaignId: string, canvasId: string | null = null) {
  const queryClient = useQueryClient()
  const canManage = useCanManage()
  const list = useCanvases(campaignId, 'workflow')
  const chosen = useMemo(() => pickCanvas(list.data, canvasId), [list.data, canvasId]) // the one asked for, else Main, else the newest
  const canvas = useCanvas(chosen?.id)
  const create = useCreateCanvas(campaignId)

  const [doc, setDoc] = useState<Doc | null>(null)
  const issues = useMemo(() => (doc ? validate(doc) : []), [doc])
  const held = issues.some((i) => i.blocksSave) // the server would refuse it: wait until it is put right
  const shown = useRef<string | null>(null) // which workflow is on screen: a saved one's id, or 'starter'

  // Put the saved workflow on screen when it arrives, else the starter. Only once: after that the person's edits rule.
  useEffect(() => {
    if (list.isLoading || list.isError) return
    if (chosen) {
      if (canvas.data && shown.current !== canvas.data.id) {
        shown.current = canvas.data.id
        setDoc(toDoc(canvas.data.doc as unknown as WorkflowDoc))
      }
    } else if (shown.current === null) {
      shown.current = 'starter'
      setDoc(STARTER)
    }
  }, [list.isLoading, list.isError, chosen, canvas.data])

  // A workflow nobody has saved yet is saved the first time a manager changes it.
  useEffect(() => {
    if (chosen || !canManage || held || !doc || create.isPending || create.isError) return
    if (stableKey(doc) === stableKey(STARTER)) return
    const timer = setTimeout(() => {
      create.mutateAsync({ kind: 'workflow', name: MAIN, doc: doc as WorkflowDoc }).then((c) => (shown.current = c.id), () => undefined)
    }, FIRST_SAVE_AFTER)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `create` is a new object each render; its state is read above
  }, [doc, chosen, canManage, held, create.isPending, create.isError])

  const saved = useMemo(() => (canvas.data ? { doc: toDoc(canvas.data.doc as unknown as WorkflowDoc), version: canvas.data.version } : undefined), [canvas.data])
  const autosave = useAutosave<Doc>({
    id: canvas.data?.id,
    saved,
    doc: doc ?? undefined,
    enabled: canManage && !held && !!canvas.data,
    save: async (d, version) => {
      const c = await saveCanvas(canvas.data!.id, { doc: d as WorkflowDoc, version })
      queryClient.setQueryData(['canvas', c.id], c)
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
      return { doc: toDoc(c.doc as unknown as WorkflowDoc), version: c.version }
    },
    onReload: async () => {
      const fresh = await canvas.refetch()
      if (fresh.data) setDoc(toDoc(fresh.data.doc as unknown as WorkflowDoc))
    },
  })

  const edit = useCallback((change: (d: Doc) => Doc) => {
    if (canManage) setDoc((d) => (d ? change(d) : d))
  }, [canManage])
  const resetToStarter = useCallback(() => edit(() => STARTER), [edit])
  /**
   * "Start again": save what is waiting, put the starter on screen at once, and keep the workflow as it was saved as a version.
   * The version is asked for right behind the reset, before the starter's own autosave (which waits for the person to pause),
   * so it holds the old workflow; and nothing the person does next can be wiped by a late reset.
   */
  const flush = autosave.flush
  const savedId = canvas.data?.id
  const startAgain = useCallback(async () => {
    if (savedId && canManage) await flush().catch(() => undefined)
    edit(() => STARTER)
    if (savedId && canManage) void keepVersion(savedId, 'Before starting again', true).catch(() => undefined) // quietly: not worth stopping for
  }, [savedId, canManage, flush, edit])
  /** Put a canvas the server changed (a restored version) on screen in place of what is shown. */
  const adopt = useCallback((fresh: Canvas) => {
    shown.current = fresh.id
    setDoc(toDoc(fresh.doc as unknown as WorkflowDoc))
  }, [])

  const unsaved = !!doc && stableKey(doc) !== stableKey(STARTER)
  const status: SaveStatus = !canManage
    ? 'readonly'
    : held
      ? 'dirty'
      : chosen
        ? autosave.status
        : create.isPending
          ? 'saving'
          : create.isError
            ? 'error'
            : unsaved
              ? 'dirty'
              : 'saved'

  return {
    doc, edit, resetToStarter, startAgain, adopt, issues, canManage, canvasId: canvas.data?.id ?? null, canvasName: chosen?.name ?? MAIN, retryLoad: () => void list.refetch(),
    loading: list.isLoading || (!!chosen && canvas.isLoading) || (!doc && !list.isError),
    loadError: list.isError ? list.error : null,
    save: {
      status, problem: autosave.problem ?? (create.isError ? create.error.message : null), conflict: autosave.conflict, keepMine: autosave.keepMine, loadTheirs: autosave.loadTheirs,
      flush: autosave.flush,
      retry: () => {
        create.reset()
        void autosave.flush()
      },
    },
  }
}
