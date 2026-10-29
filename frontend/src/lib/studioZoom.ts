import { useCallback, useState } from 'react'

/** How far the dashboard can be zoomed out (to see more of it at once). 100% is the normal size. */
export const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1] as const
export const DEFAULT_ZOOM = 1
const KEY = 'synapsed-studio-zoom'

/** The nearest allowed zoom to any number (so a stored or typed value can never be odd). */
export function nearestZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ZOOM
  return ZOOM_STEPS.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best), DEFAULT_ZOOM as number)
}

/** One step in or out from a zoom (the same zoom at either end). */
export function stepZoom(current: number, direction: -1 | 1): number {
  const at = (ZOOM_STEPS as readonly number[]).indexOf(nearestZoom(current))
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, at + direction))]
}

function read(): number {
  try {
    const stored = localStorage.getItem(KEY)
    return stored === null ? DEFAULT_ZOOM : nearestZoom(Number(stored))
  } catch {
    return DEFAULT_ZOOM // storage can be blocked: the zoom is a convenience, not something to fail on
  }
}

/** The viewer's own zoom, remembered in their browser. It is never part of the saved dashboard. */
export function useStudioZoom() {
  const [zoom, setZoom] = useState<number>(read)
  const set = useCallback((next: number) => {
    const value = nearestZoom(next)
    setZoom(value)
    try {
      if (value === DEFAULT_ZOOM) localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, String(value))
    } catch {
      /* not remembered, still applied */
    }
  }, [])
  return { zoom, setZoom: set }
}
