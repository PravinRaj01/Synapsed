import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/cn'
import { START_OPTIONS, STAGES, type StartOption, type Stage } from '@/lib/templates'

type Card = { id: string; title: string; blurb: string; icon: LucideIcon; chips?: string[]; highlight?: boolean }

/** A list of choices as cards. Each is one button, so it works with the keyboard and a screen reader. */
function Cards({ label, cards, picked, onPick }: { label: string; cards: Card[]; picked?: string; onPick: (id: string) => void }) {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label={label}>
      {cards.map((c) => {
        const Icon = c.icon
        return (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onPick(c.id)}
              aria-pressed={picked === c.id}
              className={cn(
                'flex h-full w-full flex-col rounded-card border p-4 text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-accent',
                c.highlight ? 'border-transparent bg-accent-gradient text-white shadow-card' : 'border-line bg-inner text-ink',
                picked === c.id && !c.highlight && 'border-accent',
              )}
            >
              <span className={cn('grid size-9 place-items-center rounded-full', c.highlight ? 'bg-white/20' : 'bg-accent-tint text-accent')}>
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="mt-3 block text-sm font-semibold">{c.title}</span>
              <span className={cn('mt-1 block text-xs', c.highlight ? 'text-white/80' : 'text-muted')}>{c.blurb}</span>
              {c.chips && (
                <span className="mt-3 flex flex-wrap gap-1.5" aria-label="Customer segments">
                  {c.chips.map((chip) => (
                    <span key={chip} className="rounded-full bg-card px-2 py-0.5 text-[11px] text-muted">{chip}</span>
                  ))}
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Layer one: the kind of product (who counts), with Blank and the sample data. `includeSample` leaves out the sample, which onboarding offers on its own step. */
export function ProductGallery({ onPick, includeSample = true, picked }: { onPick: (option: StartOption) => void; includeSample?: boolean; picked?: StartOption['id'] }) {
  const options = START_OPTIONS.filter((o) => includeSample || o.kind !== 'sample')
  const cards: Card[] = options.map((o) => ({
    id: o.id, title: o.title, blurb: o.blurb, icon: o.icon, highlight: o.kind === 'sample',
    chips: o.kind === 'org' ? o.segments.map((s) => `${s.name} ${s.weight}×`) : undefined,
  }))
  return <Cards label="Product types" cards={cards} picked={picked} onPick={(id) => onPick(options.find((o) => o.id === id)!)} />
}

/** Layer two: the stage of the product, which says what you are trying to learn. */
export function StageGallery({ onPick, picked }: { onPick: (stage: Stage) => void; picked?: Stage['id'] }) {
  const cards: Card[] = STAGES.map((s) => ({ id: s.id, title: s.title, blurb: s.blurb, icon: s.icon }))
  return <Cards label="Research stages" cards={cards} picked={picked} onPick={(id) => onPick(STAGES.find((s) => s.id === id)!)} />
}
