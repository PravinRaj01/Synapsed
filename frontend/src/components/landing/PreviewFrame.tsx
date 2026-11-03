import { ArrowRight } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type RefObject } from 'react'
import { Link } from 'react-router'
import { buttonVariants } from '@/components/ui/buttonVariants'

/** True once the element has come within `margin` of the screen (a negative margin: once it is that far inside), and stays true. */
function useReached(ref: RefObject<HTMLElement | null>, margin: string) {
  const [reached, setReached] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (reached || !el) return
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setReached(true)
        watcher.disconnect()
      }
    }, { rootMargin: margin })
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [ref, reached, margin])
  return reached
}

export type PreviewProps = { /** True once the preview is properly on screen: it starts its own motion then. */ active: boolean }

type Props = {
  /** The preview's own file, loaded when the section is near the screen. */
  load: () => Promise<{ default: ComponentType<PreviewProps> }>
  /** What shows until then (a picture of the same screen), so the page does not jump. */
  placeholder: string
  /** What a screen reader hears for the whole preview. */
  label: string
  /** Space reserved while it loads, so nothing below moves. */
  minHeight: number
  /** The button under it: names the outcome. */
  cta?: string
  /** Where the button goes. */
  to?: string
}

/** One live example of the app: real components on invented data. Loaded when it is near the screen; says plainly that it is an example. */
export function PreviewFrame({ load, placeholder, label, minHeight, cta = 'Try it with your own data', to = '/signup' }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const near = useReached(box, '300px')
  const active = useReached(box, '-80px')
  const [Preview] = useState(() => lazy(load))
  const picture = <img src={placeholder} alt="" width={1440} height={900} loading="lazy" className="w-full object-cover object-top opacity-60" style={{ minHeight }} />
  return (
    <figure className="min-w-0">
      <div ref={box} className="overflow-hidden rounded-card border border-line bg-page shadow-card" style={{ minHeight }} role="group" aria-label={label}>
        {near ? (
          <Suspense fallback={picture}>
            <div className="p-3 sm:p-4"><Preview active={active} /></div>
          </Suspense>
        ) : picture}
      </div>
      <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted">
        <span>Example data: an invented finance app. Nothing here is saved.</span>
        <Link to={to} className={buttonVariants({ size: 'sm', variant: 'secondary' })}>{cta} <ArrowRight className="size-3.5" aria-hidden /></Link>
      </figcaption>
    </figure>
  )
}
