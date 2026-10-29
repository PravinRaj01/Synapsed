import GridLayout, { useContainerWidth } from 'react-grid-layout'
import { useMemo, type ReactNode } from 'react'
import { COLUMNS, inReadingOrder, ROW_HEIGHT, unfoldLayout, viewLayout, zoomColumns, type Placed, type Tile } from '@/lib/dashboard'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'

type Items = ReadonlyArray<Placed>

type Props = {
  tiles: Tile[]
  /** A wide screen gets the draggable grid; a phone gets one column, in reading order. */
  wide: boolean
  onLayout: (items: Items) => void
  /** How far the viewer has zoomed out (1 is normal). */
  zoom?: number
  render: (tile: Tile) => ReactNode
}

const MIN_W = 3 // narrower than this and a chart is unreadable
const MIN_H = 4

/**
 * The dashboard's tiles. On a wide screen they sit on a grid: drag one by its grip, resize it from its corner, and the
 * others make room. Zooming out gives the grid more columns and somewhat shorter rows, so every tile gets smaller and more fit
 * across, still filling the full width; moving and resizing work at every zoom. On a phone there is one column: each
 * tile keeps its height and the menu moves it up or down.
 */
export function DashboardGrid({ tiles, wide, onLayout, render, zoom = 1 }: Props) {
  const { width, containerRef, mounted } = useContainerWidth()
  const cols = zoomColumns(zoom)
  const shown = useMemo(() => viewLayout(tiles, cols), [tiles, cols])

  if (!wide) {
    return (
      <div className="space-y-4">
        {inReadingOrder(tiles).map((t) => (
          <div key={t.id} style={{ height: Math.max(t.layout.h * ROW_HEIGHT, 340) }}>{render(t)}</div>
        ))}
      </div>
    )
  }

  // At 100% the grid reports the saved layout as it changes. Zoomed out the shown layout is a repacked copy, so only what a
  // person does counts: after a drag or resize, the new reading order and sizes are folded back into the saved 12 columns.
  const edited = (layout: Items) => {
    if (cols !== COLUMNS) onLayout(unfoldLayout(layout))
  }
  const scale = COLUMNS / cols
  const rows = Math.sqrt(scale) // rows shrink less than columns: a chart needs some height to stay readable

  return (
    <div ref={containerRef}>
      {mounted && (
        <GridLayout
          width={width}
          layout={shown.map((l) => ({ ...l, minW: MIN_W, minH: MIN_H }))}
          gridConfig={{ cols, rowHeight: ROW_HEIGHT * rows, margin: [Math.max(8, Math.round(16 * scale)), Math.max(8, Math.round(16 * scale))], containerPadding: [0, 0], maxRows: Infinity }}
          dragConfig={{ enabled: true, bounded: false, handle: '.tile-drag', threshold: 3 }}
          resizeConfig={{ enabled: true, handles: ['se'] }}
          onLayoutChange={(layout) => cols === COLUMNS && onLayout(layout)}
          onDragStop={edited}
          onResizeStop={edited}
        >
          {tiles.map((t) => (
            <div key={t.id}>{render(t)}</div>
          ))}
        </GridLayout>
      )}
    </div>
  )
}
