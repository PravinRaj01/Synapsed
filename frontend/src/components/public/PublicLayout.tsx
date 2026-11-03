import { Link, Outlet } from 'react-router'
import { Logo } from '@/components/layout/Logo'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { buttonVariants } from '@/components/ui/buttonVariants'
import { useSession } from '@/lib/session'

/** The frame around the pages anyone can read: a simple header (sign in, or back to the app) and a footer with the legal links. */
export function PublicLayout() {
  const { data: user } = useSession()
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="sticky top-0 z-40 border-b border-line/60 bg-canvas/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link to="/" aria-label="Synapsed home"><Logo /></Link>
          <nav aria-label="Main" className="ml-4 hidden items-center gap-5 text-sm text-muted sm:flex">
            <Link to={{ pathname: '/', hash: '#how' }} className="hover:text-ink">How it works</Link>
            <Link to={{ pathname: '/', hash: '#features' }} className="hover:text-ink">Features</Link>
            <Link to={{ pathname: '/', hash: '#trust' }} className="hover:text-ink">Your data</Link>
            <Link to="/docs" className="hover:text-ink">Docs</Link>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            {user ? (
              <Link to="/dashboard" className={buttonVariants({ size: 'sm' })}>Open your dashboard</Link>
            ) : (
              <>
                <Link to="/login" className="hidden px-3 text-sm font-medium text-ink hover:underline sm:inline">Sign in</Link>
                <Link to="/signup" className={buttonVariants({ size: 'sm' })}>Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted sm:px-6">
          <Logo showName className="[&>span:first-child]:size-7" />
          <nav aria-label="Legal" className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <Link to="/docs" className="hover:text-ink">Docs</Link>
            <Link to="/privacy" className="hover:text-ink">Privacy</Link>
            <Link to="/terms" className="hover:text-ink">Terms</Link>
            <a href="https://github.com/PravinRaj01/Synapsed" className="hover:text-ink">GitHub</a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
