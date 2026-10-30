import { Card } from '@/components/ui/Card'
import { cn } from '@/lib/cn'
import { colorsFor, describeSpec, foldSlices, hasData } from '@/lib/charts'
import { describePage } from '@/lib/studioShare'
import type { SharedDashboard } from '@/lib/shares'
import { Legend } from './ChartTile'
import { ChartView } from './ChartView'
import { OpportunityMatrix } from './OpportunityMatrix'

type Tile = SharedDashboard['tiles'][number]

const ROW_HEIGHT = 48 // the same as the Studio grid
const GAP = 12
const CHART_HEIGHT = 280 // stacked charts take the room they need, so no row of a long chart is cut off

function Body({ tile, fixed }: { tile: Tile; fixed: boolean }) {
  if (tile.kind === 'matrix') {
    const matrix = tile.matrix
    return matrix && matrix.points.length > 0
      ? <div className={fixed ? 'h-full overflow-y-auto' : undefined}><OpportunityMatrix bare matrix={matrix} /></div>
      : <p className="grid h-full place-items-center py-10 text-center text-sm text-muted">There were no themes to place.</p>
  }
  const { spec, result } = tile
  if (!spec) return <p className="grid h-full place-items-center px-4 text-center text-sm text-muted">No data matched the filters this chart was shared with.</p>
  if (!result || !hasData(result)) return <p className="grid h-full place-items-center text-center text-sm text-muted">Nothing to chart for this view.</p>
  const pie = spec.type === 'pie'
  const shown = pie ? foldSlices(result) : result
  const names = pie ? shown.x : shown.series.map((s) => s.name)
  return (
    <div className={cn('flex min-h-0 flex-col', fixed && 'h-full')}>
      <div className="min-h-0 flex-1"><ChartView spec={spec} result={result} height={fixed ? 'fill' : CHART_HEIGHT} /></div>
      {(names.length > 1 || pie) && <Legend names={names} colors={colorsFor(pie ? names.map((_, i) => `slice${i}`) : names)} />}
    </div>
  )
}

function TileCard({ tile, grid }: { tile: Tile; grid: boolean }) {
  const title = tile.title ?? tile.spec?.title ?? (tile.kind === 'matrix' ? 'Opportunity matrix' : 'Chart')
  const subtitle = [tile.prompt ? `Asked for: “${tile.prompt}”` : null, tile.spec && tile.result ? describeSpec(tile.spec, tile.result.measure) : null].filter(Boolean).join(' · ')
  return (
    <section
      aria-label={title}
      data-pdf-block
      className={cn('flex min-h-0 flex-col rounded-card border border-line bg-card p-4 shadow-card', grid ? 'h-full' : '')}
    >
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
      <div className="mt-2 min-h-0 flex-1"><Body tile={tile} fixed={grid} /></div>
    </section>
  )
}

/**
 * A frozen Studio dashboard, read-only. On a wide screen the charts sit where they were arranged; otherwise (a phone, or
 * `stack` for the PDF) they run one under the other in the order they were arranged.
 */
export function DashboardSnapshot({ data, wide, stack = false }: { data: SharedDashboard; wide: boolean; stack?: boolean }) {
  const grid = wide && !stack
  const tiles = [...data.tiles].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x)
  const scope = describePage(data.page as Parameters<typeof describePage>[0])
  return (
    <div className="space-y-4">
      <Card data-pdf-block>
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Insights Studio</p>
        <h2 className="mt-1 text-xl font-semibold text-ink">{data.campaign}</h2>
        <p className="mt-0.5 text-sm text-muted">{new Date(data.generated_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <p className="mt-3 text-xs text-muted">{scope ? `Filtered to ${scope}.` : 'Every pain point and request, with no page filters.'}</p>
        {data.left_out > 0 && <p className="mt-1 text-xs text-muted">{data.left_out === 1 ? 'A forecast chart is' : `${data.left_out} forecast charts are`} not included: forecasts are written on demand.</p>}
      </Card>
      {tiles.length === 0 ? (
        <Card className="py-12 text-center text-sm text-muted">There were no charts on this dashboard.</Card>
      ) : grid ? (
        <div className="grid grid-cols-12" style={{ gridAutoRows: ROW_HEIGHT, gap: GAP }}>
          {tiles.map((t) => (
            <div key={t.id} style={{ gridColumn: `${t.layout.x + 1} / span ${t.layout.w}`, gridRow: `${t.layout.y + 1} / span ${t.layout.h}` }} className="min-h-0 min-w-0">
              <TileCard tile={t} grid />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {tiles.map((t) => <TileCard key={t.id} tile={t} grid={false} />)}
        </div>
      )}
    </div>
  )
}
