import GridLayout, { useContainerWidth } from 'react-grid-layout'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { COLUMNS, inReadingOrder, ROW_HEIGHT, type Tile } from '@/lib/dashboard'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'

type Items = ReadonlyArray<{ i: string; x: number; y: number; w: number; h: number }>

type Props = {
  tiles: Tile[]
  /** A wide screen gets the draggable grid; a phone gets one column, in reading order. */
  wide: boolean
  onLayout: (items: Items) => void
  /** How far the viewer has zoomed the grid out (1 is normal). The whole grid shrinks evenly, like zooming a page, and tiles cannot be moved or resized until it is back at 100%. The saved layout is the same. */
  zoom?: number
  render: (tile: Tile) => ReactNode
}

const MIN_W = 3 // narrower than this and a chart is unreadable
const MIN_H = 4

/**
 * The dashboard's tiles. On a wide screen they sit on a 12-column grid: drag one by its grip, resize it from its corner,
 * and the others make room. On a phone there is one column: each tile keeps its height and the menu moves it up or down.
 */
export function DashboardGrid({ tiles, wide, onLayout, render, zoom = 1 }: Props) {
  const { width, containerRef, mounted } = useContainerWidth()
  const scaled = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null)

  // Scaling does not change the layout size, so the box around the grid must be told how tall the zoomed grid really is.
  useEffect(() => {
    const el = scaled.current
    if (!el || zoom === 1 || typeof ResizeObserver === 'undefined') {
      setHeight(null)
      return
    }
    const measure = () => setHeight(el.offsetHeight * zoom)
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [zoom, mounted, tiles.length])

  if (!wide) {
    return (
      <div className="space-y-4">
        {inReadingOrder(tiles).map((t) => (
          <div key={t.id} style={{ height: Math.max(t.layout.h * ROW_HEIGHT, 340) }}>{render(t)}</div>
        ))}
      </div>
    )
  }

  // Zoomed out, the grid is only for looking: its drag maths do not allow for a scaled page, so moving is off until 100%.
  return (
    <div ref={containerRef} style={zoom === 1 || height === null ? undefined : { height }}>
      {mounted && (
        <div ref={scaled} className={zoom === 1 ? undefined : '[&_.react-resizable-handle]:hidden [&_.tile-drag]:hidden'} style={zoom === 1 ? undefined : { width, transform: `scale(${zoom})`, transformOrigin: 'top center' }}>
          <GridLayout
            width={width}
            layout={tiles.map((t) => ({ i: t.id, ...t.layout, minW: MIN_W, minH: MIN_H }))}
            gridConfig={{ cols: COLUMNS, rowHeight: ROW_HEIGHT, margin: [16, 16], containerPadding: [0, 0], maxRows: Infinity }}
            dragConfig={{ enabled: zoom === 1, bounded: false, handle: '.tile-drag', threshold: 3 }}
            resizeConfig={{ enabled: zoom === 1, handles: ['se'] }}
            onLayoutChange={(layout) => onLayout(layout)}
          >
            {tiles.map((t) => (
              <div key={t.id}>{render(t)}</div>
            ))}
          </GridLayout>
        </div>
      )}
    </div>
  )
}
