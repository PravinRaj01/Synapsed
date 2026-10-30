import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }))
vi.mock('./api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import type { ChartSpec } from './charts'
import { addChartTile, addForecastTile, MAX_TILES, type Doc, type Tile } from './dashboard'
import { changeDashboard, changeWorkflow } from './studio'
import { addChartChain } from './workflow/edit'
import { MAX_NODES } from './workflow/compile'
import { STARTER } from './workflow/starter'
import type { Doc as Flow } from './workflow/registry'

const spec: ChartSpec = { type: 'bar', x: 'theme', y: 'insights', split_by: null, filters: [], limit: 8, title: 'Mine', since: null, until: null, resources: [] }
const tile = (id: string): Tile => ({ id, kind: 'chart', title: id, prompt: null, spec, layout: { x: 0, y: 0, w: 6, h: 7 } })
const saved = (tiles: Tile[], version = 3) => ({ id: 'd1', campaign_id: 'c1', kind: 'dashboard', name: 'Main', version, updated_at: '2026-10-28T00:00:00Z', updated_by: null, doc: { v: 1, page: { filters: [], since: null, until: null }, tiles } })
const putOk = (version: number) => ({ data: saved([], version), error: undefined, response: { ok: true, status: 200, headers: new Headers() } })
const conflict = (current: number) => ({ data: undefined, error: { detail: 'Someone else saved', current_version: current, updated_at: '', updated_by: null }, response: { ok: false, status: 409, headers: new Headers() } })
const addMine = (d: Doc) => addChartTile(d, { spec, title: 'Mine' }, 'mine')

let client: QueryClient
beforeEach(() => {
  for (const m of Object.values(http)) m.mockReset()
  client = new QueryClient()
})

function server(over: { list?: unknown[]; canvas?: ReturnType<typeof saved> } = {}) {
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns/{campaign_id}/canvases') return { data: over.list ?? [{ id: 'd1', name: 'Main' }] }
    if (path === '/api/v1/canvases/{canvas_id}') return { data: over.canvas ?? saved([tile('a')]) }
    if (path === '/api/v1/campaigns/{campaign_id}/charts/presets') return { data: [{ key: 'top_themes', title: 'Top', spec, result: { x: [], series: [], measure: 'm' } }] }
    if (path === '/api/v1/campaigns/{campaign_id}/opportunity-matrix') return { data: { points: [{ theme_id: 't' }] } }
    return { data: [] }
  })
}

describe('adding to the dashboard from outside the studio', () => {
  it('adds the tile to what is saved now, at its version, and gives the studio the new copy', async () => {
    server()
    http.PUT.mockResolvedValue({ ...putOk(4), data: saved([tile('mine'), tile('a')], 4) })
    const result = await changeDashboard(client, 'c1', addMine)
    expect(result).toEqual({ added: true })
    const body = http.PUT.mock.calls[0][1].body
    expect(body.version).toBe(3)
    expect(body.doc.tiles.map((t: Tile) => t.id)).toEqual(['mine', 'a']) // the new chart on top, the existing one kept
    expect(client.getQueryData(['canvas', 'd1'])).toMatchObject({ version: 4 }) // the studio does not refetch a saved dashboard on its own
  })

  it('starts from the standard dashboard when none is saved, instead of replacing it with one tile', async () => {
    server({ list: [] })
    http.POST.mockResolvedValue({ data: saved([], 1) })
    await changeDashboard(client, 'c1', addMine)
    const body = http.POST.mock.calls[0][1].body
    expect(body).toMatchObject({ kind: 'dashboard', name: 'Main' })
    const kinds = body.doc.tiles.map((t: Tile) => t.kind)
    expect(kinds[0]).toBe('chart') // the new tile first
    expect(kinds).toContain('matrix') // the standard dashboard's matrix is still there
    expect(kinds.length).toBeGreaterThanOrEqual(3)
  })

  it('adds a forecast tile with its settings', async () => {
    server()
    http.PUT.mockResolvedValue(putOk(4))
    await changeDashboard(client, 'c1', (d) => addForecastTile(d, { metric: 'impact', theme_id: null, segment_id: null, horizon_weeks: 8, narrative: false }, 'Weighted pain points per week, 8 weeks ahead'))
    const first = http.PUT.mock.calls[0][1].body.doc.tiles[0]
    expect(first).toMatchObject({ kind: 'forecast', title: 'Weighted pain points per week, 8 weeks ahead', forecast: { metric: 'impact', horizon_weeks: 8 } })
  })

  it('leaves a full dashboard alone and says so', async () => {
    server({ canvas: saved(Array.from({ length: MAX_TILES }, (_, i) => tile(`t${i}`))) })
    expect(await changeDashboard(client, 'c1', addMine)).toEqual({ added: false, reason: 'full' })
    expect(http.PUT).not.toHaveBeenCalled()
  })

  it('tries again on the other persons version when someone saved first', async () => {
    let reads = 0
    http.GET.mockImplementation(async (path: string) => {
      if (path === '/api/v1/campaigns/{campaign_id}/canvases') return { data: [{ id: 'd1', name: 'Main' }] }
      reads += 1
      return { data: reads === 1 ? saved([tile('a')], 3) : saved([tile('a'), tile('theirs')], 4) }
    })
    http.PUT.mockResolvedValueOnce(conflict(4)).mockResolvedValueOnce(putOk(5))
    expect(await changeDashboard(client, 'c1', addMine)).toEqual({ added: true })
    expect(http.PUT).toHaveBeenCalledTimes(2)
    expect(http.PUT.mock.calls[1][1].body.version).toBe(4)
    expect(http.PUT.mock.calls[1][1].body.doc.tiles.map((t: Tile) => t.id)).toEqual(['mine', 'a', 'theirs']) // their work is kept
  })

  it('gives up with a reason after two collisions, and passes other errors on', async () => {
    server()
    http.PUT.mockResolvedValue(conflict(9))
    await expect(changeDashboard(client, 'c1', addMine)).rejects.toThrow(/changed by someone else/)
    http.PUT.mockReset()
    http.PUT.mockResolvedValue({ data: undefined, error: { detail: 'Only an owner or PM can change this.' }, response: { ok: false, status: 403, headers: new Headers() } })
    await expect(changeDashboard(client, 'c1', addMine)).rejects.toThrow(/owner or PM/)
  })
})

describe('adding to the workflow from outside the builder', () => {
  const savedFlow = (doc: Flow, version = 5) => ({ id: 'w1', campaign_id: 'c1', kind: 'workflow', name: 'Main', version, updated_at: '2026-10-28T00:00:00Z', updated_by: null, doc })
  const addChain = (flow: Flow) => addChartChain(flow, spec, 'Mine')
  const flowServer = (flow: Flow | null, version = 5) => {
    http.GET.mockImplementation(async (path: string, init?: { params?: { query?: { kind?: string } } }) => {
      if (path === '/api/v1/campaigns/{campaign_id}/canvases') return { data: flow && init?.params?.query?.kind === 'workflow' ? [{ id: 'w1', name: 'Main' }] : [] }
      if (path === '/api/v1/canvases/{canvas_id}') return { data: savedFlow(flow!, version) }
      return { data: [] }
    })
  }

  it('adds the chain to the saved workflow at its version, and gives the builder the new copy', async () => {
    const existing: Flow = { v: 1, nodes: [STARTER.nodes[0]], edges: [] }
    flowServer(existing)
    http.PUT.mockResolvedValue({ ...putOk(6), data: savedFlow(existing, 6) })
    expect(await changeWorkflow(client, 'c1', addChain)).toEqual({ added: true })
    const body = http.PUT.mock.calls[0][1].body
    expect(body.version).toBe(5)
    expect(body.doc.nodes.map((n: { type: string }) => n.type)).toEqual(['source', 'source', 'chart']) // what was there, then the new chain
    expect(body.doc.edges).toHaveLength(1)
    expect(client.getQueryData(['canvas', 'w1'])).toMatchObject({ version: 6 }) // the builder does not refetch a saved workflow on its own
  })

  it("starts from the builder's starter when none is saved, so the starter is not replaced by two nodes", async () => {
    flowServer(null)
    http.POST.mockResolvedValue({ data: savedFlow(STARTER, 1) })
    await changeWorkflow(client, 'c1', addChain)
    const body = http.POST.mock.calls[0][1].body
    expect(body).toMatchObject({ kind: 'workflow', name: 'Main' })
    expect(body.doc.nodes).toHaveLength(STARTER.nodes.length + 2)
    expect(body.doc.nodes.slice(0, STARTER.nodes.length)).toEqual(STARTER.nodes)
  })

  it('tries once more on the other person\'s version when they saved first', async () => {
    const mine: Flow = { v: 1, nodes: [STARTER.nodes[0]], edges: [] }
    const theirs: Flow = { v: 1, nodes: [STARTER.nodes[0], STARTER.nodes[1]], edges: [{ id: 'link-1', source: 'source-1', target: 'analyse-1' }] }
    let reads = 0
    http.GET.mockImplementation(async (path: string, init?: { params?: { query?: { kind?: string } } }) => {
      if (path === '/api/v1/campaigns/{campaign_id}/canvases') return { data: init?.params?.query?.kind === 'workflow' ? [{ id: 'w1', name: 'Main' }] : [] }
      if (path === '/api/v1/canvases/{canvas_id}') return { data: reads++ === 0 ? savedFlow(mine, 5) : savedFlow(theirs, 6) }
      return { data: [] }
    })
    http.PUT.mockResolvedValueOnce(conflict(6)).mockResolvedValueOnce({ ...putOk(7), data: savedFlow(theirs, 7) })
    expect(await changeWorkflow(client, 'c1', addChain)).toEqual({ added: true })
    expect(http.PUT.mock.calls[1][1].body.version).toBe(6)
    expect(http.PUT.mock.calls[1][1].body.doc.nodes.map((n: { id: string }) => n.id)).toEqual(expect.arrayContaining(['source-1', 'analyse-1'])) // on top of theirs
  })

  it('gives up with a message when it keeps losing the race', async () => {
    flowServer({ v: 1, nodes: [], edges: [] })
    http.PUT.mockResolvedValue(conflict(9))
    await expect(changeWorkflow(client, 'c1', addChain)).rejects.toThrow(/changed by someone else/)
  })

  it('saves nothing when the workflow is full', async () => {
    const full: Flow = { v: 1, nodes: Array.from({ length: MAX_NODES - 1 }, (_, i) => ({ id: 'source-' + (i + 1), type: 'source' as const, position: { x: i * 10, y: 0 }, config: { mode: 'all' as const } })), edges: [] }
    flowServer(full)
    expect(await changeWorkflow(client, 'c1', addChain)).toEqual({ added: false, reason: 'full' })
    expect(http.PUT).not.toHaveBeenCalled()
    expect(http.POST).not.toHaveBeenCalled()
  })
})
