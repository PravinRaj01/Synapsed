import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { TOUR_STEPS } from '@/lib/guide'
import { placeCard } from '@/lib/tourPlacement'
import { useGuide } from '@/stores/guide'

type Box = { top: number; left: number; width: number; height: number }

const EDGE = 16 // the card stays this far from the screen edge
const RING = 6 // the highlight stands this far outside the element

/** The first element of a step's targets that is on screen, scrolled into view; null for a step with none (or none showing). */
function find(target: string | string[] | null): HTMLElement | null {
  for (const name of [target].flat()) {
    const el = name ? document.querySelector<HTMLElement>(`[data-tour="${name}"]`) : null
    if (!el || el.getClientRects().length === 0) continue
    el.scrollIntoView({ block: 'nearest', inline: 'center' })
    return el
  }
  return null
}

const boxOf = (el: HTMLElement): Box => {
  const r = el.getBoundingClientRect()
  return { top: r.top, left: r.left, width: r.width, height: r.height }
}

/**
 * A short guided tour of the main areas. It never opens by itself and never blocks the page: a card with a highlight
 * ring, and the page underneath stays usable. Escape or the close button ends it.
 */
export function Tour() {
  const { tourOpen, tourStep, nextStep, backStep, stopTour } = useGuide()
  const step = TOUR_STEPS[tourStep]
  const [box, setBox] = useState<Box | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const card = useRef<HTMLDivElement>(null)

  // Follow the target through scrolling and resizing.
  useLayoutEffect(() => {
    if (!tourOpen) return
    const place = () => {
      const el = find(step.target)
      setBox(el ? boxOf(el) : null)
      if (card.current) setSize({ width: card.current.offsetWidth, height: card.current.offsetHeight })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [tourOpen, step])

  useEffect(() => {
    if (!tourOpen) return
    card.current?.querySelector<HTMLButtonElement>('[data-tour-next]')?.focus() // so Enter moves on and a screen reader reads the step
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stopTour()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tourOpen, tourStep, stopTour])

  if (!tourOpen) return null

  const last = tourStep === TOUR_STEPS.length - 1
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(352, vw - EDGE * 2)
  const { top, left } = placeCard(box, { width, height: size.height || (box ? 180 : 220) }, { width: vw, height: vh }, { edge: EDGE, ring: RING })
  const style: React.CSSProperties = { width, top, left }

  return (
    <>
      {box && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-[60] rounded-2xl ring-2 ring-accent transition-all duration-200 motion-reduce:transition-none"
          style={{ top: box.top - RING, left: box.left - RING, width: box.width + RING * 2, height: box.height + RING * 2, boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.35)' }}
        />
      )}
      {!box && <div aria-hidden className="pointer-events-none fixed inset-0 z-[60] bg-black/35" />}
      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-label="Product tour"
        className="fixed z-[70] rounded-card border border-line bg-card p-5 shadow-lift"
        style={style}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-medium text-muted" aria-live="polite">
            Step {tourStep + 1} of {TOUR_STEPS.length}
          </p>
          <button type="button" onClick={stopTour} aria-label="Close the tour" className="-m-1 grid size-7 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <h2 className="mt-1 text-lg font-semibold tracking-tight text-ink">{step.title}</h2>
        <p className="mt-1 text-sm text-muted">{step.body}</p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={stopTour} className={last ? 'invisible' : undefined}>
            Skip
          </Button>
          <div className="flex gap-2">
            {tourStep > 0 && (
              <Button variant="secondary" size="sm" onClick={backStep}>
                Back
              </Button>
            )}
            <Button data-tour-next size="sm" onClick={nextStep}>
              {last ? 'Done' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </>
  )
}
