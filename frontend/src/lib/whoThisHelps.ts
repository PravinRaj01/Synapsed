import type { Persona } from './personas'

export const MAX_HELPED = 4

type ThemeSegment = { segment_id: string | null; insights: number; share: number }

/** The personas whose segment raised this theme, biggest share first, at most MAX_HELPED. Nothing matches without personas. */
export function whoThisHelps(personas: Persona[], segments: ThemeSegment[]) {
  const bySegment = new Map(segments.filter((s) => s.segment_id && s.insights > 0).map((s) => [s.segment_id, s]))
  return personas
    .filter((p) => p.segment_id && bySegment.has(p.segment_id))
    .map((p) => {
      const s = bySegment.get(p.segment_id)!
      return { id: p.id, name: p.name, segment: p.segment ?? '', insights: s.insights, percent: Math.round(s.share * 100) }
    })
    .sort((a, b) => b.percent - a.percent || b.insights - a.insights || a.name.localeCompare(b.name))
    .slice(0, MAX_HELPED)
}
