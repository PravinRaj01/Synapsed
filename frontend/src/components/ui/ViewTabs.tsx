import { Link } from 'react-router'
import { cn } from '@/lib/cn'

export type ViewTab = { to: string; label: string; /** A number shown beside the name; left out while it is not known yet. */ count?: number }

/**
 * A page's own navigation: underline tabs across the full width, each tab an equal share. Each view has its own address, so they are links.
 * Deliberately unlike SegmentedControl, which is for an option inside the page's content.
 */
export function ViewTabs({ label, tabs, current }: { label: string; tabs: ViewTab[]; current: string }) {
  return (
    <nav aria-label={label} className="mb-6 border-b border-line print:hidden">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((t) => {
          const here = t.to === current
          return (
            <li key={t.to}>
              <Link
                to={t.to}
                aria-current={here ? 'page' : undefined}
                className={cn('-mb-px flex items-center justify-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition-colors', here ? 'border-accent text-ink' : 'border-transparent text-muted hover:border-line hover:text-ink')}
              >
                {t.label}
                {t.count !== undefined && <span className={cn('rounded-full px-2 py-0.5 text-xs tabular-nums', here ? 'bg-accent-tint text-accent' : 'bg-inner text-muted')}>{t.count.toLocaleString()}</span>}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
