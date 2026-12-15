import { BookOpenCheck, FlaskConical, LayoutDashboard, Map as MapIcon, MessageSquareText, Settings, type LucideIcon } from 'lucide-react'

/** `also`: sub-pages that belong under this item without a side-panel entry of their own (they still have their own address). */
export type NavChild = { slug: string; label: string; also?: string[] }
export type NavSection = { id: string; label: string; to: string; icon: LucideIcon; children?: NavChild[] }

/** The side panel, top to bottom. A section with children expands into sub-pages at `<to>/<slug>`. */
export const NAV_SECTIONS: NavSection[] = [
  { id: 'dashboard', label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
  { id: 'vault', label: 'Vault', to: '/vault', icon: BookOpenCheck },
  { id: 'chat', label: 'Chat', to: '/chat', icon: MessageSquareText },
  {
    id: 'roadmap', label: 'Roadmap', to: '/roadmap', icon: MapIcon,
    children: [{ slug: 'problem-space', label: 'Problem space', also: ['pain-points'] }, { slug: 'personas', label: 'Personas' }, { slug: 'insights', label: 'Insights Studio' }, { slug: 'board', label: 'Roadmap board' }, { slug: 'executive-report', label: 'Executive report' }],
  },
  { id: 'laboratory', label: 'Laboratory', to: '/laboratory', icon: FlaskConical, children: [{ slug: 'builder', label: 'Workflow builder' }, { slug: 'scenario', label: 'Scenario' }] },
]

/** Pinned to the bottom of the panel. */
export const SETTINGS_SECTION: NavSection = {
  id: 'settings', label: 'Settings', to: '/settings', icon: Settings,
  children: [{ slug: 'workspace', label: 'Workspace' }, { slug: 'members', label: 'Members' }, { slug: 'campaign', label: 'Campaign' }, { slug: 'integrations', label: 'Integrations' }, { slug: 'ai-models', label: 'AI models' }, { slug: 'notifications', label: 'Notifications' }],
}

export const ALL_SECTIONS = [...NAV_SECTIONS, SETTINGS_SECTION]

export const sectionFor = (pathname: string) => ALL_SECTIONS.find((s) => pathname === s.to || pathname.startsWith(`${s.to}/`))
/** The side-panel item a sub-page belongs to: the one with that slug, or the one that lists it under `also`. */
export const childFor = (section: NavSection, slug: string | undefined) => section.children?.find((c) => c.slug === slug || c.also?.includes(slug ?? ''))
/** Whether the address is this item's page, or one of the pages that sit under it. */
export const childIsCurrent = (section: NavSection, child: NavChild, pathname: string) => [child.slug, ...(child.also ?? [])].some((slug) => pathname === `${section.to}/${slug}`)
export const defaultSlug = (section: NavSection) => section.children?.[0]?.slug
export const defaultPath = (section: NavSection) => (defaultSlug(section) ? `${section.to}/${defaultSlug(section)}` : section.to)

/** Pages that fill the whole window (a canvas) rather than sit in a padded column. The side panel shows as its icon rail there. */
export const isFullBleed = (pathname: string) => pathname === '/laboratory/builder'

/** What the in-page tabs used to put in the address (`?tab=`), mapped to the sub-page that replaced them. */
const LEGACY_TABS: Record<string, Record<string, string>> = {
  roadmap: { report: 'problem-space', insights: 'insights', board: 'board', personas: 'personas' },
  laboratory: { pipeline: 'builder', scenario: 'scenario', builder: 'builder' }, // the Pipeline page is gone: its old links open the builder
  settings: { workspace: 'workspace', members: 'members', campaign: 'campaign', integrations: 'integrations', 'ai-models': 'ai-models', notifications: 'notifications' },
}

/**
 * Where a section's bare address (or an old `?tab=` link) should land: its first sub-page, or the one the tab named.
 * Coming back from Atlassian or Notion (`?jira=`, `?notion=`) always lands on Integrations. Other query parameters are kept.
 */
export function landingFor(section: NavSection, params: URLSearchParams): string {
  const tab = params.get('tab')
  const slug = section.id === 'settings' && (params.has('jira') || params.has('notion')) ? 'integrations' : ((tab && LEGACY_TABS[section.id]?.[tab]) || defaultSlug(section))
  const rest = new URLSearchParams(params)
  rest.delete('tab')
  const query = rest.toString()
  return `${slug ? `${section.to}/${slug}` : section.to}${query ? `?${query}` : ''}`
}
