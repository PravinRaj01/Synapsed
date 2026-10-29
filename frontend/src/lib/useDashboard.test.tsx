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

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useDashboard('c1'), { wrapper })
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
    expect(http.PUT).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: 'c1' } }, body: { doc: expect.objectContaining({ tiles: [tile('m', 6)] }) } })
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
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/my-dashboard', { params: { path: { campaign_id: 'c1' } } })
    await waitFor(() => expect(result.current.doc?.tiles[0].layout.w).toBe(12))
    expect(result.current.mine.has).toBe(false)
  })
})
