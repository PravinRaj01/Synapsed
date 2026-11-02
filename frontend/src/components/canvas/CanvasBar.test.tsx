import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
  unwrapEmpty: async (call: Promise<{ error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const saved = vi.hoisted(() => ({ downloadText: vi.fn() }))
vi.mock('@/lib/download', () => saved)
const screenSize = vi.hoisted(() => ({ wide: true }))
vi.mock('@/lib/useWide', () => ({ useWide: () => screenSize.wide }))

import type { CanvasKind, DashboardDoc } from '@/lib/canvases'
import { CanvasBar } from './CanvasBar'

const row = (id: string, name: string, created: string) => ({ id, campaign_id: 'c1', kind: 'dashboard', name, version: 1, updated_by: null, updated_at: '2026-11-02T10:00:00Z', created_at: created })
// Listed newest change first, as the server does; the bar shows them in the order they were made.
const LIST = [row('b', 'Experiments', '2026-11-01T09:00:00Z'), row('a', 'Main', '2026-10-30T09:00:00Z')]
const BLANK = { v: 1, page: { filters: [], since: null, until: null }, tiles: [] } as unknown as DashboardDoc

let list = LIST
beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
  saved.downloadText.mockReset()
  screenSize.wide = true
  list = LIST
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns/{campaign_id}/canvases') return { data: list }
    if (path === '/api/v1/canvases/{canvas_id}/export') return { data: { format: 'synapsed.dashboard', format_version: 1, name: 'Main', doc: {}, refs: {} } }
    return { data: [] }
  })
})

function show({ canManage = true, activeId = 'a' as string | null, kind = 'dashboard' as CanvasKind } = {}) {
  const props = { onSwitch: vi.fn(), onAdopt: vi.fn(), flush: vi.fn().mockResolvedValue(undefined) }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CanvasBar kind={kind} campaignId="c1" activeId={activeId} activeName={activeId === 'b' ? 'Experiments' : 'Main'} canManage={canManage} blank={() => BLANK} {...props} />
    </QueryClientProvider>,
  )
  return { ...props, user: userEvent.setup() }
}

describe('the tabs', () => {
  it('lists the saved dashboards in the order they were made and marks the open one', async () => {
    show({ activeId: 'b' })
    await screen.findByRole('tab', { name: 'Experiments' })
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Main', 'Experiments'])
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true'])
  })

  it('switches when another tab is chosen, but not when the open one is', async () => {
    const { user, onSwitch } = show({ activeId: 'a' })
    await user.click(await screen.findByRole('tab', { name: 'Main' }))
    expect(onSwitch).not.toHaveBeenCalled()
    await user.click(screen.getByRole('tab', { name: 'Experiments' }))
    expect(onSwitch).toHaveBeenCalledWith('b')
  })

  it('shows a single Main tab, with no menu about it, while nothing is saved yet', async () => {
    list = []
    show({ activeId: null })
    expect(await screen.findByRole('tab', { name: 'Main' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /About/ })).not.toBeInTheDocument()
  })

  it('is a list to choose from on a phone', async () => {
    screenSize.wide = false
    const { user, onSwitch } = show({ activeId: 'a' })
    await screen.findByRole('option', { name: 'Experiments' })
    const select = screen.getByRole('combobox', { name: 'Saved dashboards' })
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Main', 'Experiments'])
    await user.selectOptions(select, 'b')
    expect(onSwitch).toHaveBeenCalledWith('b')
  })
})

describe('who can change what', () => {
  it('lets an owner or PM add, rename, copy, keep versions, export and delete', async () => {
    const { user } = show()
    await user.click(await screen.findByRole('button', { name: 'Add a dashboard' }))
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent?.trim())).toEqual(['New blank dashboard…', 'Import a file…'])
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: /About “Main”/ }))
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent?.trim())).toEqual(['Rename…', 'Make a copy…', 'Versions…', 'Export as a file', 'Delete…'])
  })

  it('lets anyone else look at versions and export, and nothing else', async () => {
    const { user } = show({ canManage: false })
    expect(screen.queryByRole('button', { name: 'Add a dashboard' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /About “Main”/ }))
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent?.trim())).toEqual(['Versions…', 'Export as a file'])
  })
})

describe('what the menus do', () => {
  it('makes a new blank dashboard and opens it', async () => {
    http.POST.mockResolvedValue({ data: { ...row('n', 'Weekly review', '2026-11-02T11:00:00Z'), doc: BLANK } })
    const { user, onSwitch } = show()
    await user.click(await screen.findByRole('button', { name: 'Add a dashboard' }))
    await user.click(await screen.findByRole('menuitem', { name: /New blank dashboard/ }))
    const dialog = await screen.findByRole('dialog', { name: 'New blank dashboard' })
    const name = within(dialog).getByRole('textbox')
    await user.clear(name)
    await user.type(name, '  Weekly   review ')
    await user.click(within(dialog).getByRole('button', { name: 'Create the dashboard' }))
    await waitFor(() => expect(onSwitch).toHaveBeenCalledWith('n'))
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/canvases', { params: { path: { campaign_id: 'c1' } }, body: { kind: 'dashboard', name: 'Weekly review', doc: BLANK } })
  })

  it('shows the server\'s reason in the dialog when the name is taken, and stays open', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'This campaign already has a dashboard called “Main”.' } })
    const { user, onSwitch } = show()
    await user.click(await screen.findByRole('button', { name: 'Add a dashboard' }))
    await user.click(await screen.findByRole('menuitem', { name: /New blank dashboard/ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Create the dashboard' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already has a dashboard')
    expect(onSwitch).not.toHaveBeenCalled()
  })

  it('saves what is waiting, then copies, and opens the copy', async () => {
    http.POST.mockResolvedValue({ data: { ...row('copy', 'Main (copy)', '2026-11-02T11:00:00Z'), doc: BLANK } })
    const { user, flush, onSwitch } = show()
    await user.click(await screen.findByRole('button', { name: /About “Main”/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Make a copy/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Copy “Main”' })
    expect(within(dialog).getByRole('textbox')).toHaveValue('Main (copy)')
    await user.click(within(dialog).getByRole('button', { name: 'Make the copy' }))
    await waitFor(() => expect(onSwitch).toHaveBeenCalledWith('copy'))
    expect(flush).toHaveBeenCalled()
    expect(http.POST).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/duplicate', { params: { path: { canvas_id: 'a' } }, body: { name: 'Main (copy)' } })
  })

  it('renames the open one with its saved document and new name', async () => {
    http.GET.mockImplementation(async (path: string) => (path === '/api/v1/canvases/{canvas_id}' ? { data: { ...row('a', 'Main', '2026-10-30T09:00:00Z'), version: 4, doc: BLANK } } : { data: list }))
    http.PUT.mockResolvedValue({ data: { ...row('a', 'Overview', '2026-10-30T09:00:00Z'), version: 5, doc: BLANK }, response: { ok: true } })
    const { user } = show()
    await user.click(await screen.findByRole('button', { name: /About “Main”/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Rename/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Rename “Main”' })
    const name = within(dialog).getByRole('textbox')
    await user.clear(name)
    await user.type(name, 'Overview')
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Renamed to “Overview”.'))
    expect(http.PUT).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: 'a' } }, body: { doc: BLANK, version: 4, name: 'Overview' } })
  })

  it('exports the open one as a file', async () => {
    const { user } = show()
    await user.click(await screen.findByRole('button', { name: /About “Main”/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Export as a file/ }))
    await waitFor(() => expect(saved.downloadText).toHaveBeenCalled())
    expect(saved.downloadText.mock.calls[0][0]).toBe('main.synds')
    expect(toast.success).toHaveBeenCalledWith('Saved main.synds.')
  })

  it('asks before deleting, and goes back to the default tab after', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const { user, onSwitch } = show()
    await user.click(await screen.findByRole('button', { name: /About “Main”/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete “Main”?' })
    expect(http.DELETE).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Delete the dashboard' }))
    await waitFor(() => expect(onSwitch).toHaveBeenCalledWith(null))
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: 'a' } } })
  })

  it('keeps everything when the delete is cancelled', async () => {
    const { user, onSwitch } = show()
    await user.click(await screen.findByRole('button', { name: /About “Main”/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(http.DELETE).not.toHaveBeenCalled()
    expect(onSwitch).not.toHaveBeenCalled()
  })
})
