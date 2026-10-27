import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import type { OpportunityMatrix as Matrix } from '@/lib/charts'
import { themeCross, type Cross, type Nudge, type Tile } from '@/lib/dashboard'
import { OpportunityMatrix } from './OpportunityMatrix'
import { PHONE_ARRANGE, TileFrame, WIDE_ARRANGE } from './TileFrame'

type Props = {
  tile: Tile
  matrix: { data?: Matrix; isLoading: boolean; isError: boolean; error: Error | null; refetch: () => unknown }
  cross: Cross | null
  wide: boolean
  onCross: (next: Cross | null) => void
  onRemove: () => void
  onNudge: (how: Nudge) => void
  onMove: (direction: -1 | 1) => void
}

/** The opportunity matrix as a tile. A dot, or a theme in its list, filters the other charts to that theme. */
export function MatrixTile({ tile, matrix, cross, wide, onCross, onRemove, onNudge, onMove }: Props) {
  const picked = cross && cross.sourceId === tile.id && cross.values ? cross.values : []
  return (
    <TileFrame
      title={tile.title ?? 'Opportunity matrix'}
      badge={<span className="shrink-0 rounded-full bg-inner px-2 py-0.5 text-xs font-normal text-muted">All themes</span>}
      draggable={wide}
      arrange={wide ? WIDE_ARRANGE : PHONE_ARRANGE}
      onNudge={onNudge}
      onMove={onMove}
      onRemove={onRemove}
    >
      <div className="h-full overflow-y-auto">
        {matrix.isLoading ? (
          <div role="status" aria-label="Loading the matrix" aria-busy="true"><Skeleton className="h-72 w-full" /></div>
        ) : matrix.isError ? (
          <div className="py-8 text-center">
            <p role="alert" className="text-sm text-negative">{matrix.error?.message}</p>
            <Button className="mt-3" size="sm" onClick={() => void matrix.refetch()}>Try again</Button>
          </div>
        ) : matrix.data && matrix.data.points.length > 0 ? (
          <OpportunityMatrix bare matrix={matrix.data} picked={picked} onPickTheme={(label) => onCross(themeCross(tile.id, label, cross))} />
        ) : (
          <p className="py-10 text-center text-sm text-muted">There are no themes to place yet. Run the analysis first.</p>
        )}
      </div>
    </TileFrame>
  )
}
