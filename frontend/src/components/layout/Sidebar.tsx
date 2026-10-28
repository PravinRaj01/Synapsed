import { LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useLocation } from 'react-router'
import { cn } from '@/lib/cn'
import { isFullBleed } from '@/lib/nav'
import { useSignOut } from '@/lib/session'
import { useLayout } from '@/stores/layout'
import { SidebarNav } from './SidebarNav'
import { ThemeToggle } from './ThemeToggle'

/** The desktop side panel: the page navigation, then theme, sign out and a button that shrinks it to an icon rail. */
export function Sidebar() {
  const { sidebarCollapsed, toggleSidebar } = useLayout()
  const bleed = isFullBleed(useLocation().pathname)
  const collapsed = sidebarCollapsed || bleed // a canvas wants the room: the rail shows there, without changing the saved choice
  const signOut = useSignOut()
  return (
    <aside
      className={cn(
        'sticky top-[var(--header-h)] hidden h-[calc(100dvh-var(--header-h))] shrink-0 flex-col border-r border-line/60 py-4 transition-[width] duration-200 motion-reduce:transition-none lg:flex print:hidden',
        collapsed ? 'w-16 px-2' : 'w-60 px-3',
      )}
    >
      <SidebarNav collapsed={collapsed} />
      <div className={cn('mt-3 flex border-t border-line/60 pt-3', collapsed ? 'flex-col items-center gap-1' : 'items-center gap-1')}>
        <ThemeToggle />
        <button type="button" onClick={() => signOut.mutate()} aria-label="Sign out" title="Sign out" className="grid size-10 place-items-center rounded-xl text-muted transition-colors hover:bg-inner hover:text-ink">
          <LogOut className="size-5" aria-hidden />
        </button>
        {!bleed && (
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cn('grid size-10 place-items-center rounded-xl text-muted transition-colors hover:bg-inner hover:text-ink', !collapsed && 'ml-auto')}
        >
          {collapsed ? <PanelLeftOpen className="size-5" aria-hidden /> : <PanelLeftClose className="size-5" aria-hidden />}
        </button>
        )}
      </div>
    </aside>
  )
}
