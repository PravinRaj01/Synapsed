import { useEffect, useState } from 'react'

type Chip = { text: string; theme: number; from: [number, number]; row: number }

const THEMES = ['Report exports time out', 'Invoice totals look wrong', 'No dark mode']

// Where each pain point starts (scattered, % of the box) and which row of its theme it settles into.
const CHIPS: Chip[] = [
  { text: 'Export times out', theme: 0, from: [4, 66], row: 0 },
  { text: "PDF never finishes", theme: 0, from: [58, 6], row: 1 },
  { text: 'Big report hangs', theme: 0, from: [32, 76], row: 2 },
  { text: 'Total is off by tax', theme: 1, from: [62, 74], row: 0 },
  { text: "Invoice sum is wrong", theme: 1, from: [8, 18], row: 1 },
  { text: 'Rounding mismatch', theme: 1, from: [36, 44], row: 2 },
  { text: 'Too bright at night', theme: 2, from: [66, 40], row: 0 },
  { text: 'Want a dark theme', theme: 2, from: [24, 0], row: 1 },
]

const COLUMN = [1, 35, 69] // left edge of each theme column, in %
const prefersStill = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * A looping picture of what a theme is: loose pain points drift together and are named.
 * With reduced motion it just shows the grouped state.
 */
export function ClusterDemo() {
  const still = prefersStill()
  const [grouped, setGrouped] = useState(still)
  useEffect(() => {
    if (still) return
    const id = setInterval(() => setGrouped((g) => !g), 3200)
    return () => clearInterval(id)
  }, [still])

  return (
    <figure className="rounded-card border border-line bg-inner p-3">
      <div aria-hidden className="relative h-36 overflow-hidden">
        {THEMES.map((name, i) => (
          <div key={name} className={`absolute top-0 text-[11px] leading-tight font-semibold text-ink transition-opacity duration-700 ${grouped ? 'opacity-100' : 'opacity-0'}`} style={{ left: `${COLUMN[i]}%`, width: '30%' }}>
            {name}
          </div>
        ))}
        {CHIPS.map((c) => (
          <span
            key={c.text}
            className={`absolute w-[30%] truncate rounded-full border px-2 py-1 text-[11px] transition-all duration-1000 ease-in-out ${grouped ? 'border-accent/40 bg-accent-tint text-accent' : 'border-line bg-card text-muted'}`}
            style={grouped ? { left: `${COLUMN[c.theme]}%`, top: `${34 + c.row * 30}px` } : { left: `${c.from[0]}%`, top: `${c.from[1]}%` }}
          >
            {c.text}
          </span>
        ))}
      </div>
      <figcaption className="mt-2 text-xs text-muted">
        Example, not your data. Each small label is one pain point a customer raised. Pain points that say the same thing are grouped into a theme, and the theme is what gets scored and ranked.
      </figcaption>
    </figure>
  )
}
