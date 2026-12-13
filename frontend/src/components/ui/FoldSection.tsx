import { ChevronDown } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * A titled section whose body can be folded away, so a long list does not stand between you and what is under it.
 * A folded body is still printed: printing the report should never leave a part out.
 */
export function FoldSection({ title, count, hint, defaultOpen = true, children }: { title: string; count?: number; /** One line under the title. */ hint?: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  const body = useId()
  const hintId = useId()
  return (
    <section aria-label={title}>
      <div className="mb-2 print:hidden">
        {/* The button's name is just the title, count and action; the hint is its description, so a screen reader is not read a sentence for every button. */}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          aria-describedby={hint ? hintId : undefined}
          onClick={() => setOpen((o) => !o)}
          className="group flex w-full items-center gap-2 rounded-inner px-1 py-1.5 text-left outline-none hover:bg-inner/60 focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ChevronDown className={cn('size-5 shrink-0 text-muted transition-transform', !open && '-rotate-90')} aria-hidden />
          <span className="text-base font-semibold text-ink">{title}</span>
          {count != null && <span className="rounded-full bg-inner px-2 py-0.5 text-xs font-medium text-muted">{count}</span>}
          <span className="ml-auto shrink-0 text-xs text-muted group-hover:text-ink">{open ? 'Fold' : 'Show'}</span>
        </button>
        {hint && <p id={hintId} className="pl-8 text-xs text-muted">{hint}</p>}
      </div>
      <div id={body} className={cn(!open && 'hidden print:block')}>{children}</div>
    </section>
  )
}
