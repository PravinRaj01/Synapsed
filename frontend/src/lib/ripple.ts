export type Point = { x: number; y: number }

const POINTS = 72 // corners of the outline: enough to look round, few enough to stay cheap
const FRAMES = 28 // keyframes the browser blends between
const LOBES = 7 // waves around the edge
const WOBBLE = 0.07 // how far the edge swings in and out, as a share of the full radius

/** Ease-out: fast at first, slowing as it spreads. */
const ease = (t: number) => 1 - (1 - t) ** 3

/** The farthest the reveal has to reach: from `origin` to the corner of the screen furthest from it. */
export function reach(origin: Point, width: number, height: number): number {
  return Math.hypot(Math.max(origin.x, width - origin.x), Math.max(origin.y, height - origin.y))
}

/**
 * The outline of a wavy, growing circle as clip-path polygons, one per frame, so the new theme spreads like water.
 * The edge swings in and out around the circle and the swing travels outward and dies away, so the last frame is a plain circle
 * that covers the whole screen.
 */
export function rippleFrames(origin: Point, width: number, height: number): string[] {
  const full = reach(origin, width, height) * 1.02
  const frames: string[] = []
  for (let f = 0; f <= FRAMES; f++) {
    const t = f / FRAMES
    const radius = full * ease(t)
    const swing = full * WOBBLE * Math.sin(Math.PI * t) * (1 - t) // nothing at the start, most near the middle, gone at the end
    const phase = t * Math.PI * 3 // the ripples travel around as it spreads
    const corners: string[] = []
    for (let i = 0; i < POINTS; i++) {
      const angle = (i / POINTS) * Math.PI * 2
      const r = Math.max(0, radius + swing * Math.sin(LOBES * angle - phase))
      corners.push(`${(origin.x + r * Math.cos(angle)).toFixed(1)}px ${(origin.y + r * Math.sin(angle)).toFixed(1)}px`)
    }
    frames.push(`polygon(${corners.join(', ')})`)
  }
  return frames
}
