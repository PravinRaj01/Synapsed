import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDebounced } from './chartBatcher'
import { pickCanvas } from './activeCanvas'
import { saveCanvas, stableKey, useAutosave, useCanvas, useCanvases, useCreateCanvas, type Canvas, type DashboardDoc, type SaveStatus } from './canvases'
import { defaultDashboard, effectiveSpec, sameDoc, toDoc, type Cross, type Doc } from './dashboard'
import { useFacets, useOpportunityMatrix, usePresetCharts } from './insights'
import { useMyLayout, useResetMyLayout, useSaveMyLayout } from './myLayout'
import { chartKey, useChartTiles } from './useChartTiles'
import { useCanManage } from './workspaces'

const MAIN = 'Main' // the campaign's dashboard; its first save creates it
const FIRST_SAVE_AFTER = 1500

/**
 * Everything the Insights Studio needs about its dashboard: the saved layout (or the standard one until someone changes
 * it), the temporary click-filter, each chart's data, and saving. Owners and PMs save the team's dashboard as they go.
 * Anyone can also save an arrangement of their own, by hand: it opens first for them and the team's stays as it is.
 */
export function useDashboard(campaignId: string, canvasId: string | null = null) {
  const queryClient = useQueryClient()
  const canManage = useCanManage()
  const presets = usePresetCharts(campaignId)
  const matrix = useOpportunityMatrix(campaignId)
  const facets = useFacets(campaignId)
  const list = useCanvases(campaignId, 'dashboard')
  const chosen = useMemo(() => pickCanvas(list.data, canvasId), [list.data, canvasId]) // the one asked for, else Main, else the newest
  const canvas = useCanvas(chosen?.id)
  const create = useCreateCanvas(campaignId)
  const mine = useMyLayout(campaignId, chosen?.id, !list.isLoading)
  const saveMine = useSaveMyLayout(campaignId, chosen?.id)
  const resetMine = useResetMyLayout(campaignId, chosen?.id)
  const mineKey = `mine:${chosen?.id ?? ''}` // what `shown` holds while this dashboard's own arrangement is on screen
  const myDoc = mine.data?.doc ?? null
  const usingMine = !!myDoc

  const hasMatrix = (matrix.data?.points.length ?? 0) > 0
  const ready = presets.isSuccess && !matrix.isLoading
  const standard = useMemo(() => (ready && presets.data ? defaultDashboard(presets.data, hasMatrix) : null), [ready, presets.data, hasMatrix])

  const [doc, setDoc] = useState<Doc | null>(null)
  const [cross, setCross] = useState<Cross | null>(null)
  const shown = useRef<string | null>(null) // which dashboard is on screen: a saved one's id, its own arrangement (mineKey), or 'standard'

  // Put the person's own arrangement on screen when it arrives, else the team's saved dashboard, else the standard one.
  // Only once: after that the person's edits rule.
  useEffect(() => {
    if (list.isLoading || list.isError || mine.isLoading) return
    if (myDoc) {
      if (shown.current !== mineKey) {
        shown.current = mineKey
        setDoc(toDoc(myDoc))
      }
      return
    }
    if (chosen) {
      if (canvas.data && shown.current !== canvas.data.id) {
        shown.current = canvas.data.id
        setDoc(toDoc(canvas.data.doc))
      }
    } else if (standard && shown.current === null) {
      shown.current = 'standard'
      setDoc(standard)
    }
  }, [list.isLoading, list.isError, mine.isLoading, myDoc, mineKey, chosen, canvas.data, standard])

  // The standard charts already came with their data: do not ask the server for it again.
  useEffect(() => {
    for (const p of presets.data ?? []) queryClient.setQueryData(chartKey(campaignId, p.spec), p.result)
  }, [presets.data, campaignId, queryClient])

  // A dashboard nobody has saved yet is saved the first time a manager changes it.
  useEffect(() => {
    if (chosen || usingMine || !canManage || !doc || !standard || create.isPending || create.isError) return
    if (stableKey(doc) === stableKey(standard)) return
    const timer = setTimeout(() => {
      create.mutateAsync({ kind: 'dashboard', name: MAIN, doc: doc as DashboardDoc }).then((c) => (shown.current = c.id), () => undefined)
    }, FIRST_SAVE_AFTER)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `create` is a new object each render; its state is read above
  }, [doc, standard, chosen, usingMine, canManage, create.isPending, create.isError])

  const saved = useMemo(() => (canvas.data ? { doc: toDoc(canvas.data.doc), version: canvas.data.version } : undefined), [canvas.data])
  const autosave = useAutosave<Doc>({
    id: canvas.data?.id,
    saved,
    doc: doc ?? undefined,
    enabled: canManage && !!canvas.data && !usingMine, // your own arrangement never goes into the team's dashboard
    save: async (d, version) => {
      const c = await saveCanvas(canvas.data!.id, { doc: d as DashboardDoc, version })
      queryClient.setQueryData(['canvas', c.id], c)
      queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
      return { doc: toDoc(c.doc), version: c.version }
    },
    onReload: async () => {
      const fresh = await canvas.refetch()
      if (fresh.data) setDoc(toDoc(fresh.data.doc))
    },
  })

  // What each chart runs: its own spec, narrowed by the page filters and by what was clicked. Changes to those wait for a
  // short pause so a filter being set does not send a request per click; the first values apply at once.
  const pageNow = useDebounced(doc?.page)
  const crossNow = useDebounced(cross)
  const page = pageNow ?? doc?.page
  const specs = useMemo(
    () => (doc?.tiles ?? []).filter((t) => t.kind === 'chart').map((t) => ({ id: t.id, spec: page ? effectiveSpec(t, page, crossNow) : null })),
    [doc?.tiles, page, crossNow],
  )
  const results = useChartTiles(campaignId, specs)

  const edit = useCallback((change: (d: Doc) => Doc) => setDoc((d) => (d ? change(d) : d)), [])
  const resetLayout = useCallback(() => {
    if (standard) setDoc(standard)
    setCross(null)
  }, [standard])

  const status: SaveStatus = usingMine
    ? 'readonly'
    : chosen
    ? autosave.status
    : !canManage
      ? 'readonly'
      : create.isPending
        ? 'saving'
        : create.isError
          ? 'error'
          : doc && standard && stableKey(doc) !== stableKey(standard)
            ? 'dirty'
            : 'saved'

  // What "unchanged" means for the person's own save: their saved arrangement, else what the team has.
  const teamDoc = useMemo(() => (canvas.data ? toDoc(canvas.data.doc) : standard), [canvas.data, standard])
  const base = myDoc ? toDoc(myDoc) : teamDoc
  const mineState = {
    has: usingMine,
    changed: !!doc && !!base && !sameDoc(doc, base),
    saving: saveMine.isPending,
    resetting: resetMine.isPending,
    save: () => {
      if (!doc) return Promise.resolve()
      const sent = stableKey(doc)
      return saveMine.mutateAsync(doc as DashboardDoc).then((saved) => {
        shown.current = mineKey
        // The server fills in defaults; take its copy so "changed" is false again, unless they edited meanwhile.
        if (saved.doc) setDoc((now) => (now && stableKey(now) === sent ? toDoc(saved.doc) : now))
      })
    },
    /** Drop the personal arrangement and show the team's again. */
    reset: () =>
      resetMine.mutateAsync().then(() => {
        shown.current = chosen?.id ?? 'standard'
        if (teamDoc) setDoc(teamDoc)
        setCross(null)
      }),
  }

  /** Put a canvas the server changed (a restored version) on screen in place of what is shown. */
  const adopt = useCallback((fresh: Canvas) => {
    if (usingMine) return // their own arrangement stays; the team's dashboard changed underneath it
    shown.current = fresh.id
    setDoc(toDoc(fresh.doc))
    setCross(null)
  }, [usingMine])

  const retryLoad = useCallback(() => {
    void list.refetch()
    void presets.refetch()
  }, [list, presets])

  return {
    doc, edit, resetLayout, cross, setCross, canManage, standard, retryLoad, adopt, mine: mineState, canvasId: chosen?.id ?? null, canvasName: chosen?.name ?? MAIN,
    effective: Object.fromEntries(specs.map((s) => [s.id, s.spec])),
    results, matrix, presets, facets, loading: list.isLoading || mine.isLoading || (!!chosen && canvas.isLoading) || (!doc && !list.isError),
    loadError: list.isError ? list.error : presets.isError && !chosen ? presets.error : null,
    save: {
      status, problem: autosave.problem ?? (create.isError ? create.error.message : null), conflict: autosave.conflict, keepMine: autosave.keepMine, loadTheirs: autosave.loadTheirs,
      flush: autosave.flush,
      retry: () => {
        create.reset() // lets the first save be tried again
        void autosave.flush()
      },
    },
  }
}
