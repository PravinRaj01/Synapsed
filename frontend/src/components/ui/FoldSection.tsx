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
  return (
    <section aria-label={title}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setOpen((o) => !o)}
        className="group mb-2 flex w-full items-start gap-2 rounded-inner px-1 py-1.5 text-left outline-none hover:bg-inner/60 focus-visible:ring-2 focus-visible:ring-accent print:hidden"
      >
        <ChevronDown className={cn('mt-0.5 size-5 shrink-0 text-muted transition-transform', !open && '-rotate-90')} aria-hidden />
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-base font-semibold text-ink">
            {title}
            {count != null && <span className="rounded-full bg-inner px-2 py-0.5 text-xs font-medium text-muted">{count}</span>}
          </span>
          {hint && <span className="mt-0.5 block text-xs font-normal text-muted">{hint}</span>}
        </span>
        <span className="ml-auto shrink-0 self-center text-xs text-muted group-hover:text-ink">{open ? 'Fold' : 'Show'}</span>
      </button>
      <div id={body} className={cn(!open && 'hidden print:block')}>{children}</div>
    </section>
  )
}
