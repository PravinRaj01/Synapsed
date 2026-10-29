import { Minus, Plus } from 'lucide-react'
import { DEFAULT_ZOOM, stepZoom, ZOOM_STEPS } from '@/lib/studioZoom'

const button = 'grid size-8 place-items-center rounded-full text-muted outline-none transition-colors hover:bg-inner hover:text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:hover:bg-transparent'

/** Zoom the dashboard area out to see more at once, or in. Only for the person looking: it is not saved with the dashboard. */
export function ZoomControl({ zoom, onChange }: { zoom: number; onChange: (zoom: number) => void }) {
  return (
    <div role="group" aria-label="Zoom the dashboard" className="inline-flex items-center gap-0.5 rounded-full border border-line bg-card px-1 py-0.5">
      <button type="button" className={button} aria-label="Zoom out" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => onChange(stepZoom(zoom, -1))}><Minus className="size-4" aria-hidden /></button>
      <button type="button" className="min-w-12 rounded-full px-1 text-xs font-medium text-ink tabular-nums outline-none hover:bg-inner focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Zoom ${Math.round(zoom * 100)}%. Reset to 100%`} onClick={() => onChange(DEFAULT_ZOOM)}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className={button} aria-label="Zoom in" disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} onClick={() => onChange(stepZoom(zoom, 1))}><Plus className="size-4" aria-hidden /></button>
    </div>
  )
}
