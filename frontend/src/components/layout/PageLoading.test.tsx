import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense, lazy } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canPreload, pageLoaders, preloadPage } from '@/lib/pages'
import { PageErrorBoundary } from './PageErrorBoundary'
import { PageFallback } from './PageFallback'

describe('PageFallback', () => {
  it('announces that the page is loading, once, and draws page-shaped blocks', () => {
    const { container } = render(<PageFallback />)
    const status = screen.getByRole('status', { name: 'Loading the page' })
    expect(status).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(3)
  })

  it('stands in for a page that is still being fetched, then gives way to it', async () => {
    let arrive!: (page: { default: () => React.ReactElement }) => void
    const Late = lazy(() => new Promise<{ default: () => React.ReactElement }>((resolve) => (arrive = resolve)))
    render(
      <Suspense fallback={<PageFallback />}>
        <Late />
      </Suspense>,
    )
    expect(screen.getByRole('status', { name: 'Loading the page' })).toBeInTheDocument()
    arrive({ default: () => <h1>Arrived</h1> })
    expect(await screen.findByRole('heading', { name: 'Arrived' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading the page' })).not.toBeInTheDocument()
  })
})

describe('PageErrorBoundary', () => {
  const reload = vi.fn()
  let failing = true
  const Page = () => {
    if (failing) throw new Error('chunk failed')
    return <p>The page</p>
  }

  beforeEach(() => {
    failing = true
    reload.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined) // React and the boundary both report the error
    vi.stubGlobal('location', { ...window.location, reload })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows what went wrong and a way out instead of a blank screen', async () => {
    render(<PageErrorBoundary resetKey="/a"><Page /></PageErrorBoundary>)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('This page could not load')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload the page' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('renders its children when nothing is wrong', () => {
    failing = false
    render(<PageErrorBoundary resetKey="/a"><Page /></PageErrorBoundary>)
    expect(screen.getByText('The page')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('tries again when the address changes, so one bad page does not break the rest', () => {
    const { rerender } = render(<PageErrorBoundary resetKey="/roadmap"><Page /></PageErrorBoundary>)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    failing = false
    rerender(<PageErrorBoundary resetKey="/vault"><Page /></PageErrorBoundary>)
    expect(screen.getByText('The page')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('stays on the message while the address is the same', () => {
    const { rerender } = render(<PageErrorBoundary resetKey="/roadmap"><Page /></PageErrorBoundary>)
    failing = false
    rerender(<PageErrorBoundary resetKey="/roadmap"><Page /></PageErrorBoundary>)
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})

describe('page preloading', () => {
  it('knows every page the router renders', () => {
    expect(Object.keys(pageLoaders).sort()).toEqual(['chat', 'dashboard', 'docs', 'forgotPassword', 'invite', 'laboratory', 'landing', 'legal', 'onboarding', 'roadmap', 'settings', 'shared', 'signup', 'vault'])
  })

  it('ignores a name that is not a page, such as a section with no page of its own', () => {
    expect(() => preloadPage('nonsense')).not.toThrow()
  })

  it('does not spend data on a data-saver or 2G connection, and does otherwise', () => {
    expect(canPreload({ saveData: true })).toBe(false)
    expect(canPreload({ effectiveType: '2g' })).toBe(false)
    expect(canPreload({ effectiveType: 'slow-2g' })).toBe(false)
    expect(canPreload({ effectiveType: '4g' })).toBe(true)
    expect(canPreload({})).toBe(true)
    expect(canPreload(undefined)).toBe(true)
  })
})
