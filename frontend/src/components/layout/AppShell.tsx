import { AnimatePresence, motion } from 'motion/react'
import { useEffect } from 'react'
import { Outlet, useLocation } from 'react-router'
import { NewCampaignDialog } from '@/components/campaigns/NewCampaignDialog'
import { Tour } from '@/components/tour/Tour'
import { cn } from '@/lib/cn'
import { isFullBleed } from '@/lib/nav'
import { useWide } from '@/lib/useWide'
import { preloadAppPages } from '@/lib/pages'
import { CampaignScope } from './CampaignScope'
import { Logo } from './Logo'
import { MobileNav } from './MobileNav'
import { NotificationBell } from './NotificationBell'
import { PageErrorBoundary } from './PageErrorBoundary'
import { Sidebar } from './Sidebar'
import { UserMenu } from './UserMenu'

/** The frame around every signed-in page: a slim top bar, the side panel, and the page with a fade between sections. */
export function AppShell() {
  const location = useLocation()
  const bleed = isFullBleed(location.pathname) // a canvas: edge to edge from the tablet width up (a phone gets a list in the usual column)
  const wide = useWide() // from 640px up the campaign picker sits in the top bar; on a phone it gets a row of its own below
  const section = location.pathname.split('/')[1] // moving between a section's sub-pages keeps the page in place
  useEffect(() => {
    // Fetch the other pages' code once the app is up, so a first visit is rarely a wait.
    const timer = setTimeout(preloadAppPages, 1500)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className="min-h-dvh bg-canvas [--header-h:4rem]">
      <Tour />
      <NewCampaignDialog />
      <header className="sticky top-0 z-40 h-[var(--header-h)] border-b border-line/60 bg-canvas/85 backdrop-blur print:hidden">
        <div className="flex h-full items-center gap-2 px-4 sm:gap-3 sm:px-6">
          <MobileNav />
          <Logo className="shrink-0 [&>span:last-child]:hidden sm:[&>span:last-child]:inline" /> {/* the mark alone on a phone */}
          <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3">
            {wide && <CampaignScope />}
            <NotificationBell />
            <UserMenu />
          </div>
        </div>
      </header>
      {!wide && (
        <div className="px-4 pt-3 print:hidden">
          <CampaignScope block />
        </div>
      )}

      <div className="flex">
        <Sidebar />
        <main className={cn('min-w-0 flex-1 px-4 pt-6 pb-16 sm:px-6', bleed && 'sm:p-0')}>
          <div className={cn('mx-auto w-full max-w-[1400px]', bleed && 'sm:max-w-none')}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={section} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                <PageErrorBoundary resetKey={location.pathname}>
                  <Outlet />
                </PageErrorBoundary>
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </div>
  )
}
