import GridLayout, { useContainerWidth } from 'react-grid-layout'
import type { ReactNode } from 'react'
import { COLUMNS, inReadingOrder, ROW_HEIGHT, type Tile } from '@/lib/dashboard'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'

type Items = ReadonlyArray<{ i: string; x: number; y: number; w: number; h: number }>

type Props = {
  tiles: Tile[]
  /** A wide screen gets the draggable grid; a phone gets one column, in reading order. */
  wide: boolean
  onLayout: (items: Items) => void
  render: (tile: Tile) => ReactNode
}

const MIN_W = 3 // narrower than this and a chart is unreadable
const MIN_H = 4

/**
 * The dashboard's tiles. On a wide screen they sit on a 12-column grid: drag one by its grip, resize it from its corner,
 * and the others make room. On a phone there is one column: each tile keeps its height and the menu moves it up or down.
 */
export function DashboardGrid({ tiles, wide, onLayout, render }: Props) {
  const { width, containerRef, mounted } = useContainerWidth()

  if (!wide) {
    return (
      <div className="space-y-4">
        {inReadingOrder(tiles).map((t) => (
          <div key={t.id} style={{ height: Math.max(t.layout.h * ROW_HEIGHT, 340) }}>{render(t)}</div>
        ))}
      </div>
    )
  }

  return (
    <div ref={containerRef}>
      {mounted && (
        <GridLayout
          width={width}
          layout={tiles.map((t) => ({ i: t.id, ...t.layout, minW: MIN_W, minH: MIN_H }))}
          gridConfig={{ cols: COLUMNS, rowHeight: ROW_HEIGHT, margin: [16, 16], containerPadding: [0, 0], maxRows: Infinity }}
          dragConfig={{ enabled: true, bounded: false, handle: '.tile-drag', threshold: 3 }}
          resizeConfig={{ enabled: true, handles: ['se'] }}
          onLayoutChange={(layout) => onLayout(layout)}
        >
          {tiles.map((t) => (
            <div key={t.id}>{render(t)}</div>
          ))}
        </GridLayout>
      )}
    </div>
  )
}
