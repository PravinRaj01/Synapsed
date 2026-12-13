import * as Menu from '@radix-ui/react-dropdown-menu'
import { ChevronDown, Loader2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import { cn } from '@/lib/cn'
import { childIsCurrent, defaultPath, NAV_SECTIONS, sectionFor, SETTINGS_SECTION, type NavSection } from '@/lib/nav'
import { preloadPage } from '@/lib/pages'
import { useAnalysing } from '@/stores/analysisRun'

const row = 'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors'
const rest = 'text-muted hover:bg-inner hover:text-ink'
const iconButton = 'grid size-10 place-items-center rounded-xl transition-colors'

type Props = { collapsed: boolean; /** The phone drawer: a section only opens (the person picks the sub-page), and a choice closes the drawer. */ drawer?: boolean; onNavigate?: () => void }

function Item({ section, collapsed, drawer, onNavigate }: Props & { section: NavSection }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const listId = useId()
  const Icon = section.icon
  const active = sectionFor(pathname)?.id === section.id
  const [chosen, setChosen] = useState<boolean | null>(null) // null: open while this section is the current one
  useEffect(() => setChosen(null), [active])
  const open = chosen ?? active
  const analysing = useAnalysing() && section.id === 'vault' // analysis lives on the Vault: show it is still going from any page
  const tour = `nav-${section.id}`
  const warm = { onPointerEnter: () => preloadPage(section.id), onFocus: () => preloadPage(section.id) } // fetch the page's code as the pointer or focus arrives

  if (!section.children) {
    return (
      <li>
        <NavLink
          to={section.to}
          data-tour={tour}
          {...warm}
          title={analysing ? `${section.label}: an analysis is running` : collapsed ? section.label : undefined}
          aria-label={analysing ? `${section.label}, an analysis is running` : collapsed ? section.label : undefined}
          onClick={onNavigate}
          className={({ isActive }) => cn(collapsed ? iconButton : row, 'relative', isActive ? 'bg-ink text-ink-contrast' : rest)}
        >
          <Icon className="size-5 shrink-0" aria-hidden />
          {!collapsed && <span>{section.label}</span>}
          {analysing && !collapsed && <Loader2 className="ml-auto size-4 shrink-0 animate-spin text-accent" aria-hidden />}
          {analysing && collapsed && <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full border-2 border-canvas bg-accent motion-safe:animate-pulse" aria-hidden />}
        </NavLink>
      </li>
    )
  }

  if (collapsed) {
    // On the icon rail a section opens a small menu beside it, with its sub-pages.
    return (
      <li>
        <Menu.Root>
          <Menu.Trigger data-tour={tour} {...warm} title={section.label} aria-label={section.label} className={cn(iconButton, active ? 'bg-inner text-ink' : rest)}>
            <Icon className="size-5" aria-hidden />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content side="right" align="start" sideOffset={10} className="anim-menu z-50 min-w-48 rounded-card border border-line bg-card p-2 shadow-lift">
              <Menu.Label className="px-3 py-1.5 text-xs font-medium text-muted">{section.label}</Menu.Label>
              {section.children.map((child) => (
                <Menu.Item key={child.slug} asChild>
                  <Link to={`${section.to}/${child.slug}`} aria-current={childIsCurrent(section, child, pathname) ? 'page' : undefined} className={cn('block cursor-pointer rounded-inner px-3 py-2 text-sm outline-none data-[highlighted]:bg-inner', childIsCurrent(section, child, pathname) ? 'font-medium text-ink' : 'text-ink')}>
                    {child.label}
                  </Link>
                </Menu.Item>
              ))}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </li>
    )
  }

  return (
    <li>
      <button
        type="button"
        data-tour={tour}
        {...warm}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          if (active || drawer) return setChosen(!open)
          navigate(defaultPath(section)) // wide screens: one click opens the section and goes to its first sub-page
          onNavigate?.()
        }}
        className={cn(row, active ? 'bg-inner text-ink' : rest)}
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        <span className="flex-1 text-left">{section.label}</span>
        <ChevronDown className={cn('size-4 shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ul id={listId} className="mt-1 mb-1 ml-5 space-y-0.5 border-l border-line pl-3">
          {section.children.map((child) => (
            <li key={child.slug}>
              <Link
                to={`${section.to}/${child.slug}`}
                onClick={onNavigate}
                aria-current={childIsCurrent(section, child, pathname) ? 'page' : undefined}
                className={cn('block rounded-lg px-3 py-1.5 text-sm transition-colors', childIsCurrent(section, child, pathname) ? 'bg-ink font-medium text-ink-contrast' : rest)}
              >
                {child.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/** The page navigation, shared by the desktop side panel (full or icon rail) and the phone drawer. */
export function SidebarNav(props: Props) {
  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      <ul className={cn('space-y-1', props.collapsed && 'flex flex-col items-center')}>
        {NAV_SECTIONS.map((section) => <Item key={section.id} section={section} {...props} />)}
      </ul>
      <ul className={cn('mt-auto space-y-1 pt-3', props.collapsed && 'flex flex-col items-center')}>
        <Item section={SETTINGS_SECTION} {...props} />
      </ul>
    </nav>
  )
}
