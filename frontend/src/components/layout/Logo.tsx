import { cn } from '@/lib/cn'
import mark from '@/assets/brand/logo-mark.svg'
import markInverse from '@/assets/brand/logo-mark-inverse.svg'

/** The Synapsed mark, with the wordmark beside it. `inverse` is the white-circle mark for green surfaces. */
export function Logo({ className, showName = true, inverse = false }: { className?: string; showName?: boolean; inverse?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className="size-9 shrink-0">
        <img src={inverse ? markInverse : mark} alt="" className="size-full" />
      </span>
      {showName && <span className="text-base font-semibold tracking-tight text-ink">Synapsed</span>}
    </span>
  )
}
