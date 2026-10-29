import type { components } from '@/api/schema'
import { formatValue } from './charts'

export type Breakdown = components['schemas']['BreakdownOut']

const times = (weight: number) => `${formatValue(weight)}×`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The customer group that adds the most to the score, in a sentence a person can check against the table. */
export function topContributorText(b: Breakdown): string {
  const top = b.segments[0]
  if (!top || b.raw <= 0) return 'There are no pain points in this theme yet.'
  const share = Math.round(top.share * 100)
  const who = top.name === 'No segment' ? 'Pain points with no customer segment' : `${top.name} customers (each counts ${times(top.weight)})`
  const average = top.insights ? formatValue(top.points / top.weight / top.insights) : '0'
  return `${who} give ${share}% of this score: ${plural(top.insights, 'pain point')} at an average severity of ${average} out of 5.`
}

/** How the raw sum becomes the 0-100 number: scaled against the strongest theme. */
export function scaleText(b: Breakdown): string {
  if (b.raw <= 0) return 'It scores 0 because nothing has been counted for it yet.'
  if (b.strongest_raw === null || b.business_impact >= 99.995) return `Its total is ${formatValue(b.raw)}, the highest in the campaign, so it scores 100 and every other theme is shown against it.`
  return `Its total is ${formatValue(b.raw)} against ${formatValue(b.strongest_raw)} for the strongest theme, so it scores ${Math.round(b.business_impact)} out of 100.`
}

/** What the card's confidence rests on. */
export function confidenceText(b: Breakdown): string {
  const c = b.confidence
  const agree = c.cohesion === null ? 'not measured' : `${Math.round(c.cohesion * 100)}% alike`
  return `Confidence ${c.score} out of 10: ${plural(c.sources, 'source')}, ${plural(c.mentions, 'mention')}, and the pain points are ${agree}.`
}

/** The five severities with how many pain points each has, and the tallest so the bars can be scaled. */
export function severityBars(b: Breakdown): { level: number; count: number }[] {
  return [1, 2, 3, 4, 5].map((level) => ({ level, count: b.severity[String(level)] ?? 0 }))
}
