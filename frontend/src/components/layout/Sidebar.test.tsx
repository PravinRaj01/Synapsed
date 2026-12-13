import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ getSession: vi.fn(), signOut: vi.fn() }))
vi.mock('@/lib/auth', () => ({ authClient: auth, getAccessToken: vi.fn(), clearAccessToken: vi.fn() }))

import { IDLE, useAnalysisRuns } from '@/stores/analysisRun'
import { useLayout } from '@/stores/layout'
import { MobileNav } from './MobileNav'
import { Sidebar } from './Sidebar'
import { SidebarNav } from './SidebarNav'

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname}</p>
}

function show(ui: ReactNode, url = '/dashboard') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

const nav = () => screen.getByRole('navigation', { name: 'Main' })

beforeEach(() => {
  localStorage.clear()
  useLayout.setState({ sidebarCollapsed: false })
  useAnalysisRuns.setState({ runs: {} })
  auth.signOut.mockReset()
})

describe('SidebarNav, full width', () => {
  it('lists the pages, marks the current one, and shows the open section\'s sub-pages', () => {
    show(<SidebarNav collapsed={false} />, '/roadmap/board')
    expect(within(nav()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
    expect(within(nav()).getByRole('link', { name: 'Chat' })).toBeInTheDocument()
    expect(within(nav()).getByRole('button', { name: 'Roadmap' })).toHaveAttribute('aria-expanded', 'true')
    const subpages = within(nav()).getAllByRole('link').map((a) => a.textContent)
    expect(subpages).toEqual(['Dashboard', 'Vault', 'Chat', 'Problem space', 'Personas', 'Insights Studio', 'Roadmap board', 'Executive report'])
    expect(within(nav()).getByRole('link', { name: 'Roadmap board' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav()).getByRole('link', { name: 'Insights Studio' })).not.toHaveAttribute('aria-current')
    expect(within(nav()).getByRole('button', { name: 'Laboratory' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('marks the dashboard as current on the dashboard', () => {
    show(<SidebarNav collapsed={false} />, '/dashboard')
    expect(within(nav()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav()).getByRole('button', { name: 'Roadmap' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens another section and goes to its first sub-page in one click', async () => {
    const user = show(<SidebarNav collapsed={false} />, '/dashboard')
    await user.click(within(nav()).getByRole('button', { name: 'Laboratory' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/laboratory/builder')
    expect(within(nav()).getByRole('button', { name: 'Laboratory' })).toHaveAttribute('aria-expanded', 'true')
    expect(within(nav()).getByRole('link', { name: 'Workflow builder' })).toHaveAttribute('aria-current', 'page')
  })

  it('folds and unfolds the section you are in, without leaving the page', async () => {
    const user = show(<SidebarNav collapsed={false} />, '/roadmap/insights')
    await user.click(within(nav()).getByRole('button', { name: 'Roadmap' }))
    expect(within(nav()).getByRole('button', { name: 'Roadmap' })).toHaveAttribute('aria-expanded', 'false')
    expect(within(nav()).queryByRole('link', { name: 'Personas' })).not.toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/roadmap/insights')
    await user.click(within(nav()).getByRole('button', { name: 'Roadmap' }))
    expect(within(nav()).getByRole('link', { name: 'Personas' })).toBeInTheDocument()
  })

  it('moves between sub-pages with a link', async () => {
    const user = show(<SidebarNav collapsed={false} />, '/roadmap/problem-space')
    await user.click(within(nav()).getByRole('link', { name: 'Personas' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/roadmap/personas')
    expect(within(nav()).getByRole('link', { name: 'Personas' })).toHaveAttribute('aria-current', 'page')
  })

  it('keeps Problem space current on the pain points page, which has no entry of its own', () => {
    show(<SidebarNav collapsed={false} />, '/roadmap/pain-points?theme=t1')
    expect(within(nav()).getByRole('link', { name: 'Problem space' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav()).queryByRole('link', { name: 'Pain points' })).not.toBeInTheDocument()
    expect(within(nav()).getByRole('link', { name: 'Personas' })).not.toHaveAttribute('aria-current')
  })

  it('keeps Settings at the bottom with its own sub-pages', async () => {
    const user = show(<SidebarNav collapsed={false} />, '/settings/campaign')
    expect(within(nav()).getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-expanded', 'true')
    await user.click(within(nav()).getByRole('link', { name: 'Integrations' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/integrations')
  })
})

describe('SidebarNav, icon rail', () => {
  it('shows every page as an icon with its name, and the current one marked', () => {
    show(<SidebarNav collapsed />, '/dashboard')
    expect(within(nav()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav()).getByRole('link', { name: 'Chat' })).toHaveAttribute('title', 'Chat')
    expect(within(nav()).getByRole('button', { name: 'Roadmap' })).toBeInTheDocument()
    expect(within(nav()).queryByText('Dashboard')).not.toBeInTheDocument() // icons only
  })

  it('opens a menu of sub-pages beside a section, and goes to the one chosen', async () => {
    const user = show(<SidebarNav collapsed />, '/dashboard')
    await user.click(within(nav()).getByRole('button', { name: 'Roadmap' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Problem space', 'Personas', 'Insights Studio', 'Roadmap board', 'Executive report'])
    await user.click(within(menu).getByRole('menuitem', { name: 'Insights Studio' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/roadmap/insights')
  })
})

describe('Sidebar', () => {
  it('links the docs beside the theme button, on the rail too', () => {
    show(<Sidebar />)
    expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs')
  })

  it('shrinks to an icon rail and back, and remembers it', async () => {
    const user = show(<Sidebar />)
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
    expect(within(nav()).getByText('Dashboard')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    expect(within(nav()).queryByText('Dashboard')).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('synapsed-layout')!).state.sidebarCollapsed).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(within(nav()).getByText('Dashboard')).toBeInTheDocument()
  })

  it('starts as an icon rail for someone who collapsed it before', () => {
    useLayout.setState({ sidebarCollapsed: true })
    show(<Sidebar />)
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
  })

  it('starts as the rail on the builder canvas, and the button still opens it for that visit only', async () => {
    const user = show(<Sidebar />, '/laboratory/builder')
    expect(within(nav()).queryByText('Dashboard')).not.toBeInTheDocument() // the rail
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' })) // the button is still there
    expect(within(nav()).getByText('Dashboard')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('synapsed-layout') ?? '{"state":{"sidebarCollapsed":false}}').state.sidebarCollapsed).toBe(false) // the saved choice is untouched
    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(within(nav()).queryByText('Dashboard')).not.toBeInTheDocument()
  })

  it('has the theme switch and the collapse button at the bottom, and no sign out next to them', () => {
    show(<Sidebar />)
    expect(screen.getByRole('button', { name: /Switch to (dark|light) theme/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Sign out/ })).not.toBeInTheDocument()
  })
})

describe('MobileNav', () => {
  it('opens the menu in a drawer, and a chosen sub-page closes it', async () => {
    const user = show(<MobileNav />, '/dashboard')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    const drawer = await screen.findByRole('dialog', { name: 'Menu' })
    // On a phone a section only opens: the person picks the sub-page.
    await user.click(within(drawer).getByRole('button', { name: 'Laboratory' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/dashboard')
    await user.click(within(drawer).getByRole('link', { name: 'Scenario' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/laboratory/scenario')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('has no sign out in the drawer: that is only in the account menu, which asks first', async () => {
    const user = show(<MobileNav />)
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await screen.findByRole('dialog', { name: 'Menu' })
    expect(screen.queryByRole('button', { name: /Sign out/ })).not.toBeInTheDocument()
  })

  it('closes with its close button', async () => {
    const user = show(<MobileNav />)
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(await screen.findByRole('button', { name: 'Close menu' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('an analysis running while another page is open', () => {
  const running = () => useAnalysisRuns.setState({ runs: { c1: { ...IDLE, running: true, batch: 1, total: 8, remaining: 8 } } })

  it('marks Vault in the sidebar, and only while the run lasts', () => {
    running()
    show(<SidebarNav collapsed={false} />)
    expect(within(nav()).getByRole('link', { name: 'Vault, an analysis is running' })).toHaveAttribute('href', '/vault')
    expect(within(nav()).getAllByRole('link').filter((l) => /analysis is running/.test(l.getAttribute('aria-label') ?? ''))).toHaveLength(1) // only Vault
    act(() => useAnalysisRuns.setState({ runs: { c1: { ...IDLE } } })) // the run ends
    expect(within(nav()).queryByRole('link', { name: /analysis is running/ })).not.toBeInTheDocument()
  })

  it('marks the Vault icon on the collapsed rail', () => {
    running()
    show(<SidebarNav collapsed />)
    expect(within(nav()).getByRole('link', { name: 'Vault, an analysis is running' })).toBeInTheDocument()
  })

  it('marks the phone menu button, so it shows with the drawer closed', () => {
    running()
    show(<MobileNav />)
    expect(screen.getByRole('button', { name: 'Open menu (an analysis is running)' })).toBeInTheDocument()
  })
})
