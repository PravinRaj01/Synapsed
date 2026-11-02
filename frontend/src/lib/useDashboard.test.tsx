import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }))
vi.mock('./api', () => ({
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

const team = vi.hoisted(() => ({
  manager: false,
  autosaveEnabled: [] as boolean[],
  list: [] as { id: string; name: string }[],
  canvas: undefined as undefined | { id: string; version: number; doc: unknown },
}))
vi.mock('./workspaces', () => ({ useCanManage: () => team.manager }))
vi.mock('./chartBatcher', () => ({ useDebounced: (v: unknown) => v }))
vi.mock('./useChartTiles', () => ({ chartKey: () => ['chart'], useChartTiles: () => ({}) }))
vi.mock('./insights', () => ({
  usePresetCharts: () => ({ data: [], isSuccess: true, isError: false, refetch: vi.fn() }),
  useOpportunityMatrix: () => ({ data: { points: [] }, isLoading: false }),
  useFacets: () => ({ data: undefined }),
}))
vi.mock('./canvases', async (original) => ({
  ...(await original<typeof import('./canvases')>()),
  useCanvases: () => ({ data: team.list, isLoading: false, isError: false, refetch: vi.fn() }),
  useCanvas: () => ({ data: team.canvas, isLoading: false, refetch: vi.fn() }),
  useCreateCanvas: () => ({ isPending: false, isError: false, reset: vi.fn(), mutateAsync: vi.fn().mockResolvedValue({ id: 'new' }) }),
  useAutosave: (o: { enabled: boolean }) => {
    team.autosaveEnabled.push(o.enabled)
    return { status: 'saved', problem: null, conflict: null, keepMine: vi.fn(), loadTheirs: vi.fn(), flush: vi.fn() }
  },
  saveCanvas: vi.fn(),
}))

import { useDashboard } from './useDashboard'

const tile = (id: string, w: number) => ({ id, kind: 'matrix', layout: { x: 0, y: 0, w, h: 8 } })
const board = (w: number) => ({ v: 1, page: { filters: [], since: null, until: null }, tiles: [tile('m', w)] })
const TEAM = board(12)
const MINE = board(6)

function setup(canvasId: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useDashboard('c1', canvasId), { wrapper })
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  team.manager = false
  team.autosaveEnabled = []
  team.list = [{ id: 'team-1', name: 'Main' }]
  team.canvas = { id: 'team-1', version: 3, doc: TEAM }
  http.GET.mockResolvedValue({ data: { doc: null, updated_at: null } })
})

describe("a person's own Studio arrangement", () => {
  it("opens the team's dashboard when nothing is saved, and offers to save only after a change", async () => {
    const { result } = setup()
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(12))
    expect(result.current.mine).toMatchObject({ has: false, changed: false })
    act(() => result.current.edit((d) => ({ ...d, tiles: [tile('m', 4)] as typeof d.tiles })))
    expect(result.current.mine.changed).toBe(true)
  })

  it('saves the arrangement for the person, and then opens it first', async () => {
    http.PUT.mockResolvedValue({ data: { doc: MINE, updated_at: '2026-10-30T10:00:00Z' } })
    const { result } = setup()
    await waitFor(() => expect(result.current.doc).not.toBeNull())
    act(() => result.current.edit((d) => ({ ...d, tiles: [tile('m', 6)] as typeof d.tiles })))
    await act(() => result.current.mine.save())
    expect(http.PUT).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/my-layout', { params: { path: { canvas_id: 'team-1' } }, body: { doc: expect.objectContaining({ tiles: [tile('m', 6)] }) } })
    await waitFor(() => expect(result.current.mine).toMatchObject({ has: true, changed: false }))
    expect(result.current.save.status).toBe('readonly')
  })

  it("shows the person's own arrangement instead of the team's when they have one", async () => {
    http.GET.mockResolvedValue({ data: { doc: MINE, updated_at: '2026-10-30T10:00:00Z' } })
    const { result } = setup()
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(6))
    expect(result.current.mine.has).toBe(true)
  })

  it("keeps a manager's own arrangement out of the team's dashboard", async () => {
    team.manager = true
    http.GET.mockResolvedValue({ data: { doc: MINE, updated_at: '2026-10-30T10:00:00Z' } })
    const { result } = setup()
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(6))
    expect(team.autosaveEnabled.at(-1)).toBe(false) // nothing they do here is autosaved to the team
  })

  it("still autosaves a manager's changes to the team's dashboard when they have no arrangement of their own", async () => {
    team.manager = true
    setup()
    await waitFor(() => expect(team.autosaveEnabled.at(-1)).toBe(true))
  })

  it("goes back to the team's dashboard when reset", async () => {
    http.GET.mockResolvedValue({ data: { doc: MINE, updated_at: '2026-10-30T10:00:00Z' } })
    http.DELETE.mockResolvedValue({ data: undefined })
    const { result } = setup()
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(6))
    await act(() => result.current.mine.reset())
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/my-layout', { params: { path: { canvas_id: 'team-1' } } })
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(12))
    expect(result.current.mine.has).toBe(false)
  })
})

describe('more than one saved dashboard', () => {
  beforeEach(() => {
    team.list = [{ id: 'team-1', name: 'Main' }, { id: 'team-2', name: 'Experiments' }]
    team.canvas = { id: 'team-2', version: 1, doc: board(8) }
  })

  it('opens the one asked for, and reports which it is', async () => {
    const { result } = setup('team-2')
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(8))
    expect(result.current.canvasId).toBe('team-2')
    expect(result.current.canvasName).toBe('Experiments')
  })

  it('falls back to Main when the one asked for is gone', async () => {
    team.canvas = { id: 'team-1', version: 3, doc: TEAM }
    const { result } = setup('deleted')
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(12))
    expect(result.current.canvasId).toBe('team-1')
  })

  it("asks for, and saves, the person's own arrangement of that dashboard, not of another", async () => {
    http.PUT.mockResolvedValue({ data: { doc: board(4), updated_at: '2026-11-02T00:00:00Z' } })
    const { result } = setup('team-2')
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(8))
    expect(http.GET).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/my-layout', { params: { path: { canvas_id: 'team-2' } } })
    act(() => result.current.edit((d) => ({ ...d, tiles: [tile('m', 4)] as typeof d.tiles })))
    await act(() => result.current.mine.save())
    expect(http.PUT).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/my-layout', expect.objectContaining({ params: { path: { canvas_id: 'team-2' } } }))
  })

  it('puts a restored dashboard on screen in place of what was there', async () => {
    const { result } = setup('team-2')
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(8))
    act(() => result.current.adopt({ id: 'team-2', doc: board(5), version: 9 } as never))
    expect(result.current.doc?.tiles[0].layout.w).toBe(5)
  })
})

describe('the first save of a dashboard nobody has saved yet', () => {
  it('does not flash the loading state when the dashboard gets its id', async () => {
    team.list = []
    team.canvas = undefined
    http.GET.mockImplementation((path: string) =>
      path === '/api/v1/campaigns/{campaign_id}/my-dashboard' ? Promise.resolve({ data: { doc: null, updated_at: null } }) : new Promise(() => undefined), // the new dashboard's own answer is slow
    )
    const { result, rerender } = setup()
    await waitFor(() => expect(result.current.loading).toBe(false))
    team.list = [{ id: 'main', name: 'Main' }]
    team.canvas = { id: 'main', version: 1, doc: TEAM }
    rerender()
    expect(result.current.loading).toBe(false)
    expect(result.current.canvasId).toBe('main')
  })
})
