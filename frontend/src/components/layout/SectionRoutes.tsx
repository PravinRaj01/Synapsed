import type { ReactNode } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { landingFor, type NavSection } from '@/lib/nav'

/** A section's bare address, and its old `?tab=` links, land on the right sub-page. */
export function SectionIndex({ section }: { section: NavSection }) {
  const [params] = useSearchParams()
  return <Navigate to={landingFor(section, params)} replace />
}

/** Only renders for a sub-page the section really has; anything else goes to the section's own landing. */
export function ViewRoute({ section, children }: { section: NavSection; children: ReactNode }) {
  const { view } = useParams()
  const [params] = useSearchParams()
  if (!section.children?.some((child) => child.slug === view)) return <Navigate to={landingFor(section, params)} replace />
  return <>{children}</>
}
