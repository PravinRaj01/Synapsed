import { useQueryClient } from '@tanstack/react-query'
import { Download, FileText, RotateCcw, Save } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { CanvasBar } from '@/components/canvas/CanvasBar'
import { ShareDialog } from '@/components/share/ShareDialog'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConflictBanner, SaveNote } from '@/components/ui/SaveNote'
import { ChartCardSkeleton, Loading } from '@/components/ui/Skeleton'
import { pickCanvas, remembered, useWantedCanvas } from '@/lib/activeCanvas'
import { useCampaigns } from '@/lib/campaigns'
import { keepVersion } from '@/lib/canvasVersions'
import { useCanvases, type DashboardDoc } from '@/lib/canvases'
import type { PromptChart } from '@/lib/charts'
import { addChartTile, clickToFilter, EMPTY_DOC, moveInOrder, nudgeTile, removeTile, sameDoc, setTile, withLayout, type Tile } from '@/lib/dashboard'
import { fileSlug } from '@/lib/report'
import { saveDashboardPdf } from '@/lib/studioPdf'
import { dashboardPayload, snapshotFrom } from '@/lib/studioShare'
import { changeWorkflow } from '@/lib/studio'
import { useStudioZoom } from '@/lib/studioZoom'
import { addChartChain } from '@/lib/workflow/edit'
import { useWide } from '@/lib/useWide'
import { useDashboard } from '@/lib/useDashboard'
import { chartKey } from '@/lib/useChartTiles'
import { AskBar } from './AskBar'
import { ChartTile } from './ChartTile'
import { DashboardGrid } from './DashboardGrid'
import { FilterBar } from './FilterBar'
import { ForecastTile } from './ForecastTile'
import { FullScreenChart } from './FullScreenChart'
import { MatrixTile } from './MatrixTile'
import { ZoomControl } from './ZoomControl'

/**
 * The Insights Studio as a dashboard. Ask for a chart and set the filters at the top; every chart is a tile you can drag,
 * resize, open full screen or filter on its own, and clicking a bar, slice or point filters the other charts. Owners and
 * PMs have the layout saved as they go.
 */
function Studio({ campaignId, canvasId, onSwitch }: { campaignId: string; canvasId: string | null; onSwitch: (id: string | null) => void }) {
  const queryClient = useQueryClient()
  const wide = useWide()
  const { zoom, setZoom } = useStudioZoom()
  const board = useDashboard(campaignId, canvasId)
  const [fullscreen, setFullscreen] = useState<string | null>(null)
  const [makingPdf, setMakingPdf] = useState(false)
  const navigate = useNavigate()
  const campaignName = useCampaigns().data?.find((c) => c.id === campaignId)?.name ?? 'Dashboard'
  const { doc, edit, cross, setCross, effective, results, matrix, facets, save, mine } = board

  if (board.loadError) {
    return (
      <Card className="py-10 text-center">
        <p role="alert" className="text-sm text-negative">{board.loadError.message}</p>
        <Button className="mt-3" size="sm" onClick={board.retryLoad}>Try again</Button>
      </Card>
    )
  }
  if (board.loading || !doc) {
    return (
      <Loading label="Loading the studio" className="space-y-4">
        <ChartCardSkeleton className="h-24" />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2"><ChartCardSkeleton /><ChartCardSkeleton /></div>
      </Loading>
    )
  }

  // The PDF and the share link show what is on screen, so wait until every chart that has a spec has its numbers.
  const chartsReady = !matrix.isLoading && doc.tiles.every((t) => t.kind !== 'chart' || !effective[t.id] || !!results[t.id]?.data || !!results[t.id]?.isError)
  const downloadPdf = async () => {
    setMakingPdf(true)
    try {
      const part = board.canvasName === 'Main' ? 'dashboard' : fileSlug(board.canvasName, 'dashboard')
      await saveDashboardPdf(snapshotFrom({ campaign: campaignName, doc, effective, results, matrix: matrix.data }), `${fileSlug(campaignName)}-${part}.pdf`)
    } catch {
      toast.error('The PDF could not be made. Try again in a moment.')
    } finally {
      setMakingPdf(false)
    }
  }

  // "Open in the builder": the chart as it is shown becomes a Source and a Chart in the campaign's workflow, and the builder opens on it.
  const openInBuilder = async (tile: Tile) => {
    const spec = effective[tile.id] ?? tile.spec
    if (!spec) return
    try {
      const outcome = await changeWorkflow(queryClient, campaignId, (flow) => addChartChain(flow, spec, tile.title ?? spec.title ?? null))
      if (!outcome.added) {
        toast.error('The workflow already has the most nodes it can hold. Remove some in the builder first.')
        return
      }
      toast.success('Added to the builder as a Source and a Chart.')
      navigate('/laboratory/builder')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be sent to the builder.')
    }
  }

  // Going back to the standard dashboard replaces the saved one, so a version of it is kept: asked for right behind the reset,
  // before the standard dashboard's own autosave (which waits for a pause), so it holds the old one. Quietly: not worth stopping for.
  const backToStandard = async () => {
    const keep = board.canvasId && board.canManage && !mine.has
    if (keep) await save.flush().catch(() => undefined)
    board.resetLayout()
    if (keep) void keepVersion(board.canvasId!, 'Before going back to the standard dashboard', true).catch(() => undefined)
  }

  const addChart = (chart: PromptChart, prompt: string) => {
    queryClient.setQueryData(chartKey(campaignId, chart.spec), chart.result) // it came with its data
    edit((d) => addChartTile(d, { spec: chart.spec, title: chart.title, prompt }))
  }
  const full = doc.tiles.find((t) => t.id === fullscreen && t.kind === 'chart')
  const fullSpec = full ? effective[full.id] : null
  const fullResult = full ? results[full.id]?.data : undefined

  const renderTile = (tile: Tile) => {
    const common = {
      tile, cross, wide,
      onCross: setCross,
      onRemove: () => edit((d) => removeTile(d, tile.id)),
      onNudge: (how: Parameters<typeof nudgeTile>[2]) => edit((d) => nudgeTile(d, tile.id, how)),
      onMove: (direction: -1 | 1) => edit((d) => moveInOrder(d, tile.id, direction)),
    }
    if (tile.kind === 'matrix') return <MatrixTile {...common} matrix={matrix} />
    if (tile.kind === 'forecast') return <ForecastTile tile={tile} campaignId={campaignId} wide={wide} onRemove={common.onRemove} onNudge={common.onNudge} onMove={common.onMove} />
    return <ChartTile {...common} spec={effective[tile.id] ?? null} query={results[tile.id]} facets={facets.data} onChange={(change) => edit((d) => setTile(d, tile.id, change))} onFullScreen={() => setFullscreen(tile.id)} onOpenInBuilder={board.canManage ? () => void openInBuilder(tile) : undefined} />
  }

  return (
    <div className="space-y-4">
      <CanvasBar kind="dashboard" campaignId={campaignId} activeId={board.canvasId} activeName={board.canvasName} canManage={board.canManage}
        blank={() => EMPTY_DOC as DashboardDoc} flush={save.flush} onSwitch={onSwitch} onAdopt={board.adopt} />
      <AskBar campaignId={campaignId} onAdd={addChart} />
      <FilterBar page={doc.page} facets={facets.data} onChange={(page) => edit((d) => ({ ...d, page }))} cross={cross} onClearCross={() => setCross(null)} />

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <SaveNote status={save.status} problem={save.problem} onRetry={save.retry} readonlyText={mine.has
          ? "You are using your own arrangement. Only you see it, and the team's dashboard is unchanged."
          : "You can filter and arrange this for yourself. Press Save as my default to keep it. Only an owner or PM changes the team's dashboard."} />
        <div className="flex flex-wrap items-center gap-2">
          {mine.changed && (
            <Button variant="secondary" size="sm" loading={mine.saving}
              onClick={() => mine.save().then(() => toast.success('Saved. This is how the studio opens for you now.'), (e) => toast.error(e instanceof Error ? e.message : 'Your arrangement was not saved.'))}>
              <Save className="size-3.5" aria-hidden /> Save as my default
            </Button>
          )}
          {mine.has && (
            <Button variant="ghost" size="sm" loading={mine.resetting}
              onClick={() => mine.reset().then(() => toast.success("Back to the team's dashboard."), (e) => toast.error(e instanceof Error ? e.message : 'Could not go back to the team dashboard.'))}>
              <RotateCcw className="size-3.5" aria-hidden /> Use the team's dashboard
            </Button>
          )}
          {board.standard && !sameDoc(doc, board.standard) && (
            <Button variant="ghost" size="sm" onClick={() => void backToStandard()}><RotateCcw className="size-3.5" aria-hidden /> Back to the standard dashboard</Button>
          )}
          <Button variant="secondary" size="sm" disabled={makingPdf || !chartsReady} onClick={downloadPdf}>
            {makingPdf ? <FileText className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />} {makingPdf ? 'Making the PDF…' : 'Download PDF'}
          </Button>
          {board.canManage && <ShareDialog campaignId={campaignId} kind="dashboard" getDashboard={() => dashboardPayload(doc, effective)} />}
          {wide && <ZoomControl zoom={zoom} onChange={setZoom} />}
        </div>
      </div>

      <ConflictBanner conflict={save.conflict} what="dashboard" onKeep={save.keepMine} onLoad={save.loadTheirs} />

      {doc.tiles.length === 0 ? (
        <Card className="py-12 text-center text-sm text-muted">The dashboard is empty. Ask for a chart above, or go back to the standard dashboard.</Card>
      ) : (
        <DashboardGrid tiles={doc.tiles} wide={wide} zoom={zoom} onLayout={(items) => edit((d) => withLayout(d, items))} render={renderTile} />
      )}

      {full && fullSpec && fullResult && (
        <FullScreenChart
          title={full.title ?? full.spec?.title ?? 'Chart'}
          spec={fullSpec}
          result={fullResult}
          picked={cross?.sourceId === full.id && cross.values ? cross.values : []}
          onPick={(label, additive) => setCross(clickToFilter(full, label, cross, additive))}
          onClose={() => setFullscreen(null)}
        />
      )}
    </div>
  )
}

/** The Roadmap page's Insights Studio sub-page. A different campaign starts a fresh dashboard rather than reusing this one's state. */
export default function InsightsStudio({ campaignId }: { campaignId: string }) {
  const [wanted, choose] = useWantedCanvas(campaignId, 'dashboard')
  const list = useCanvases(campaignId, 'dashboard')
  const open = pickCanvas(list.data, wanted, remembered(campaignId, 'dashboard'))
  // Choosing a tab starts a fresh Studio, so whatever is waiting to save goes to the dashboard it was edited on. The first
  // save of an unsaved dashboard gives it an id without a restart.
  const [opened, setOpened] = useState(0)
  const onSwitch = (id: string | null) => {
    setOpened((n) => n + 1)
    choose(id)
  }
  return <Studio key={`${campaignId}:${opened}`} campaignId={campaignId} canvasId={open?.id ?? null} onSwitch={onSwitch} />
}
