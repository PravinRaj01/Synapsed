import { Link } from 'react-router'
import { cn } from '@/lib/cn'

const VIEWS = [
  { slug: 'problem-space', label: 'Themes' },
  { slug: 'pain-points', label: 'All pain points' },
] as const

/** Switches between the themes and the pain points under them. Each view has its own address, so it is a pair of links, styled like the segmented control. */
export function ProblemSpaceViews({ current }: { current: 'problem-space' | 'pain-points' }) {
  return (
    <nav aria-label="Problem space views" className="mb-6 print:hidden">
      <ul className="inline-flex rounded-full border border-line bg-inner p-1">
        {VIEWS.map((v) => (
          <li key={v.slug}>
            <Link
              to={`/roadmap/${v.slug}`}
              aria-current={v.slug === current ? 'page' : undefined}
              className={cn('block rounded-full px-4 py-1.5 text-sm font-medium transition-colors', v.slug === current ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink')}
            >
              {v.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
