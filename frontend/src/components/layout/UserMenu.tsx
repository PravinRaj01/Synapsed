import * as Menu from '@radix-ui/react-dropdown-menu'
import { BookOpen, ChevronDown, Compass, ListChecks, LogOut, Moon, Settings, Sun } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { initials, useSession, useSignOut } from '@/lib/session'
import { useGuide } from '@/stores/guide'
import { useTheme } from '@/stores/theme'

/** The signed-in user chip in the top bar, with theme and sign-out (the only place to sign out, and it asks first). On a phone it is just the avatar, the same size as the bell. */
export function UserMenu() {
  const { data: user } = useSession()
  const signOut = useSignOut()
  const { theme, toggle } = useTheme()
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const { hidden, show, startTour } = useGuide()
  if (!user) return null
  return (
    <>
    <Menu.Root>
      <Menu.Trigger data-tour="account" className="flex h-10 items-center gap-3 rounded-full border border-line bg-card py-1 pr-3 pl-1 shadow-card max-sm:size-10 max-sm:justify-center max-sm:gap-0 max-sm:p-0" aria-label="Account menu">
        <span className="grid size-8 place-items-center rounded-full bg-accent-gradient text-xs font-semibold text-white">{initials(user)}</span>
        <span className="hidden text-left leading-tight lg:block">
          <span className="block max-w-36 truncate text-sm font-medium text-ink">{user.name}</span>
          <span className="block max-w-36 truncate text-xs text-muted">{user.email}</span>
        </span>
        <ChevronDown className="size-4 text-muted max-sm:hidden" aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} className="anim-menu z-50 min-w-56 rounded-card border border-line bg-card p-2 shadow-lift">
          <div className="px-3 py-2">
            <p className="truncate text-sm font-medium text-ink">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
          </div>
          <Menu.Separator className="my-1 h-px bg-line" />
          <Menu.Item onSelect={() => navigate('/settings')} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner">
            <Settings className="size-4" aria-hidden />
            Settings
          </Menu.Item>
          <Menu.Item onSelect={() => navigate('/docs')} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner">
            <BookOpen className="size-4" aria-hidden />
            Docs and help
          </Menu.Item>
          <Menu.Item onSelect={startTour} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner">
            <Compass className="size-4" aria-hidden />
            Take the tour
          </Menu.Item>
          {hidden[user.id] && (
            <Menu.Item onSelect={() => { show(user.id); navigate('/dashboard') }} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner">
              <ListChecks className="size-4" aria-hidden />
              Getting started
            </Menu.Item>
          )}
          <Menu.Item onSelect={() => toggle()} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner lg:hidden">
            {theme === 'dark' ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
            {theme === 'dark' ? 'Light theme' : 'Dark theme'}
          </Menu.Item>
          <Menu.Item onSelect={() => setConfirming(true)} className="flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-negative outline-none data-[highlighted]:bg-inner">
            <LogOut className="size-4" aria-hidden />
            Sign out…
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
    <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Sign out of Synapsed?" confirmLabel="Sign out" tone="danger" pending={signOut.isPending} onConfirm={() => signOut.mutate()}>
      You will need your email and password to come back.
    </ConfirmDialog>
    </>
  )
}
