import { useQueryClient } from '@tanstack/react-query'
import { Check, CloudOff, Loader2, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ChartCardSkeleton, Loading } from '@/components/ui/Skeleton'
import type { PromptChart } from '@/lib/charts'
import { addChartTile, clickToFilter, moveInOrder, nudgeTile, removeTile, sameDoc, setTile, withLayout, type Tile } from '@/lib/dashboard'
import type { SaveStatus } from '@/lib/canvases'
import { useWide } from '@/lib/useWide'
import { useDashboard } from '@/lib/useDashboard'
import { chartKey } from '@/lib/useChartTiles'
import { AskBar } from './AskBar'
import { ChartTile } from './ChartTile'
import { DashboardGrid } from './DashboardGrid'
import { FilterBar } from './FilterBar'
import { FullScreenChart } from './FullScreenChart'
import { MatrixTile } from './MatrixTile'

function SaveNote({ status, problem, onRetry }: { status: SaveStatus; problem: string | null; onRetry: () => void }) {
  const text: Record<SaveStatus, string> = {
    saved: 'All changes saved',
    saving: 'Saving…',
    dirty: 'Unsaved changes',
    conflict: 'Not saved: someone else saved first',
    error: problem ?? 'Could not save',
    readonly: 'You can filter and arrange this for yourself. Only an owner or PM can save changes.',
  }
  const Icon = status === 'saving' ? Loader2 : status === 'saved' ? Check : status === 'error' || status === 'conflict' ? CloudOff : null
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-muted">
      {Icon && <Icon className={`size-3.5 ${status === 'saving' ? 'animate-spin' : ''} ${status === 'error' || status === 'conflict' ? 'text-negative' : ''}`} aria-hidden />}
      {text[status]}
      {status === 'error' && <button type="button" onClick={onRetry} className="text-accent hover:underline">Try again</button>}
    </p>
  )
}

/**
 * The Insights Studio as a dashboard. Ask for a chart and set the filters at the top; every chart is a tile you can drag,
 * resize, open full screen or filter on its own, and clicking a bar, slice or point filters the other charts. Owners and
 * PMs have the layout saved as they go.
 */
function Studio({ campaignId }: { campaignId: string }) {
  const queryClient = useQueryClient()
  const wide = useWide()
  const board = useDashboard(campaignId)
  const [fullscreen, setFullscreen] = useState<string | null>(null)
  const { doc, edit, cross, setCross, effective, results, matrix, facets, save } = board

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
    return <ChartTile {...common} spec={effective[tile.id] ?? null} query={results[tile.id]} facets={facets.data} onChange={(change) => edit((d) => setTile(d, tile.id, change))} onFullScreen={() => setFullscreen(tile.id)} />
  }

  return (
    <div className="space-y-4">
      <AskBar campaignId={campaignId} onAdd={addChart} />
      <FilterBar page={doc.page} facets={facets.data} onChange={(page) => edit((d) => ({ ...d, page }))} cross={cross} onClearCross={() => setCross(null)} />

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <SaveNote status={save.status} problem={save.problem} onRetry={save.retry} />
        {board.standard && !sameDoc(doc, board.standard) && (
          <Button variant="ghost" size="sm" onClick={board.resetLayout}><RotateCcw className="size-3.5" aria-hidden /> Back to the standard dashboard</Button>
        )}
      </div>

      {save.conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-negative-tint px-4 py-3 text-sm text-ink">
          <span className="min-w-0 flex-1">Someone else saved this dashboard since you opened it. Keep your version to save over theirs, or load theirs and lose what you changed.</span>
          <Button size="sm" variant="secondary" onClick={save.loadTheirs}>Load theirs</Button>
          <Button size="sm" onClick={save.keepMine}>Keep mine</Button>
        </div>
      )}

      {doc.tiles.length === 0 ? (
        <Card className="py-12 text-center text-sm text-muted">The dashboard is empty. Ask for a chart above, or go back to the standard dashboard.</Card>
      ) : (
        <DashboardGrid tiles={doc.tiles} wide={wide} onLayout={(items) => edit((d) => withLayout(d, items))} render={renderTile} />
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
  return <Studio key={campaignId} campaignId={campaignId} />
}
