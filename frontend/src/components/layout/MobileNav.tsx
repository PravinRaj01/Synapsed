import * as Dialog from '@radix-ui/react-dialog'
import { LogOut, Menu, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { useSignOut } from '@/lib/session'
import { Logo } from './Logo'
import { SidebarNav } from './SidebarNav'
import { ThemeToggle } from './ThemeToggle'

/** Below the desktop breakpoint the side panel is a drawer that slides in from a menu button in the header. */
export function MobileNav() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const signOut = useSignOut()
  useEffect(() => setOpen(false), [pathname])
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger data-tour="nav-menu" aria-label="Open menu" className="grid size-10 shrink-0 place-items-center rounded-xl text-ink transition-colors hover:bg-inner lg:hidden">
        <Menu className="size-5" aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40 lg:hidden" />
        <Dialog.Content aria-describedby={undefined} className="anim-drawer-left fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-canvas p-4 shadow-lift outline-none lg:hidden">
          <div className="mb-4 flex items-center justify-between">
            <Logo />
            <Dialog.Close aria-label="Close menu" className="grid size-9 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
              <X className="size-5" aria-hidden />
            </Dialog.Close>
          </div>
          <Dialog.Title className="sr-only">Menu</Dialog.Title>
          <SidebarNav collapsed={false} drawer onNavigate={() => setOpen(false)} />
          <div className="mt-3 flex items-center gap-1 border-t border-line/60 pt-3">
            <ThemeToggle />
            <button type="button" onClick={() => signOut.mutate()} aria-label="Sign out" className="grid size-10 place-items-center rounded-xl text-muted transition-colors hover:bg-inner hover:text-ink">
              <LogOut className="size-5" aria-hidden />
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
