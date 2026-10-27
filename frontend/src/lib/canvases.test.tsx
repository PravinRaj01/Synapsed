import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }))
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

import { ApiError } from './errors'
import { CanvasConflict, saveCanvas, stableKey, useAutosave, useCanvas, useCanvases, useCreateCanvas, useDeleteCanvas } from './canvases'

const response = (status: number, headers: Record<string, string> = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers) })
const wrap = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
}

beforeEach(() => Object.values(http).forEach((m) => m.mockReset()))

describe('saveCanvas', () => {
  it('sends the document with the version it started from and returns what was saved', async () => {
    const saved = { id: 'c1', version: 3, doc: { v: 1, nodes: [], edges: [] } }
    http.PUT.mockResolvedValue({ data: saved, response: response(200) })
    const doc = { v: 1, nodes: [], edges: [] } as never
    expect(await saveCanvas('c1', { doc, version: 2, name: 'Main' })).toEqual(saved)
    expect(http.PUT).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: 'c1' } }, body: { doc, version: 2, name: 'Main' } })
  })

  it('turns "someone else saved" into a conflict that says what the server has now', async () => {
    http.PUT.mockResolvedValue({ error: { detail: 'Someone else saved this since you opened it.', current_version: 5, updated_at: '2026-10-28T10:00:00Z', updated_by: 'u2' }, response: response(409) })
    const error = await saveCanvas('c1', { doc: {} as never, version: 2 }).catch((e) => e)
    expect(error).toBeInstanceOf(CanvasConflict)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, currentVersion: 5, updatedAt: '2026-10-28T10:00:00Z', updatedBy: 'u2', message: 'Someone else saved this since you opened it.' })
  })

  it('keeps a different 409 (a name already taken) as an ordinary error with the server\'s words', async () => {
    http.PUT.mockResolvedValue({ error: { detail: 'This campaign already has a workflow called “One”.' }, response: response(409) })
    const error = await saveCanvas('c1', { doc: {} as never, version: 1 }).catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).not.toBeInstanceOf(CanvasConflict)
    expect(error.message).toContain('already has a workflow called')
  })

  it('reports a refused document and a missing right in plain words', async () => {
    http.PUT.mockResolvedValue({ error: { detail: 'nodes.0.themes.config.limit: Input should be less than or equal to 30' }, response: response(422) })
    await expect(saveCanvas('c1', { doc: {} as never, version: 1 })).rejects.toThrow('limit')
    http.PUT.mockResolvedValue({ error: { detail: 'Only an owner or PM can change a saved workflow' }, response: response(403) })
    await expect(saveCanvas('c1', { doc: {} as never, version: 1 })).rejects.toMatchObject({ status: 403, message: 'Only an owner or PM can change a saved workflow' })
  })
})

describe('the canvas queries', () => {
  it('lists a campaign\'s canvases of one kind', async () => {
    http.GET.mockResolvedValue({ data: [{ id: 'c1' }] })
    const { wrapper } = wrap()
    const { result } = renderHook(() => useCanvases('camp', 'dashboard'), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([{ id: 'c1' }]))
    expect(http.GET).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/canvases', { params: { path: { campaign_id: 'camp' }, query: { kind: 'dashboard' } } })
  })

  it('opens one and does not go back to the server on its own, so no one else\'s version can slip in', async () => {
    http.GET.mockResolvedValue({ data: { id: 'c1', version: 1 } })
    const { wrapper, client } = wrap()
    const { result } = renderHook(() => useCanvas('c1'), { wrapper })
    await waitFor(() => expect(result.current.data?.version).toBe(1))
    expect(client.getQueryCache().find({ queryKey: ['canvas', 'c1'] })?.isStale()).toBe(false)
    window.dispatchEvent(new Event('focus'))
    await new Promise((r) => setTimeout(r, 20))
    expect(http.GET).toHaveBeenCalledTimes(1)
  })

  it('waits until there is something to open', () => {
    renderHook(() => useCanvas(null), { wrapper: wrap().wrapper })
    expect(http.GET).not.toHaveBeenCalled()
  })

  it('creates one and has it ready to open', async () => {
    http.POST.mockResolvedValue({ data: { id: 'new', version: 1 }, response: response(201) })
    const { wrapper, client } = wrap()
    const { result } = renderHook(() => useCreateCanvas('camp'), { wrapper })
    await act(() => result.current.mutateAsync({ kind: 'workflow', name: 'Main', doc: { v: 1, nodes: [], edges: [] } as never }))
    expect(client.getQueryData(['canvas', 'new'])).toEqual({ id: 'new', version: 1 })
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/canvases', expect.objectContaining({ params: { path: { campaign_id: 'camp' } } }))
  })

  it('deletes one and forgets it', async () => {
    http.DELETE.mockResolvedValue({ response: response(204) })
    const { wrapper, client } = wrap()
    client.setQueryData(['canvas', 'c1'], { id: 'c1' })
    const { result } = renderHook(() => useDeleteCanvas('camp'), { wrapper })
    await act(() => result.current.mutateAsync('c1'))
    expect(client.getQueryData(['canvas', 'c1'])).toBeUndefined()
  })
})

describe('stableKey', () => {
  it('is the same for documents that mean the same, whatever order the keys come in', () => {
    expect(stableKey({ a: 1, b: { c: 2, d: 3 } })).toBe(stableKey({ b: { d: 3, c: 2 }, a: 1 }))
  })

  it('treats a missing value, null and an empty list alike, as the defaults the server fills in do', () => {
    expect(stableKey({ spec: { x: 'theme' } })).toBe(stableKey({ spec: { x: 'theme', since: null, until: null, resources: [], filters: [] } }))
  })

  it('still tells real differences apart', () => {
    expect(stableKey({ a: 1 })).not.toBe(stableKey({ a: 2 }))
    expect(stableKey({ list: [1, 2] })).not.toBe(stableKey({ list: [2, 1] })) // order in a list matters
    expect(stableKey({ a: 0 })).not.toBe(stableKey({})) // zero and false are values
    expect(stableKey({ a: false })).not.toBe(stableKey({}))
  })
})

// ---------------------------------------------------------------- autosave

type Doc = { n: number }
const saved1 = { doc: { n: 1 }, version: 1 }

function mount(overrides: Partial<Parameters<typeof useAutosave<Doc>>[0]> = {}) {
  const save = vi.fn(async (doc: Doc, version: number) => ({ doc, version: version + 1 }))
  const onSaved = vi.fn()
  const onReload = vi.fn()
  const hook = renderHook((props: { doc: Doc }) => useAutosave<Doc>({ id: 'c1', saved: saved1, doc: props.doc, enabled: true, save, onSaved, onReload, ...overrides }), { initialProps: { doc: { n: 1 } } })
  return { ...hook, save, onSaved, onReload }
}
const pause = (ms = 1500) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe('useAutosave', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('saves nothing while the document is as it was loaded', async () => {
    const { save, result } = mount()
    await pause(10_000)
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('saved')
  })

  it('saves once the person pauses, with the version it started from, and then says saved', async () => {
    const { save, onSaved, result, rerender } = mount()
    rerender({ doc: { n: 2 } })
    expect(result.current.status).toBe('dirty')
    await pause(1000)
    expect(save).not.toHaveBeenCalled() // still waiting for the pause
    await pause(500)
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 2 }, 1)
    expect(onSaved).toHaveBeenCalledWith({ doc: { n: 2 }, version: 2 })
    expect(result.current.status).toBe('saved')
  })

  it('carries the new version into the next save', async () => {
    const { save, rerender } = mount()
    rerender({ doc: { n: 2 } })
    await pause()
    rerender({ doc: { n: 3 } })
    await pause()
    expect(save.mock.calls).toEqual([[{ n: 2 }, 1], [{ n: 3 }, 2]])
  })

  it('saves only the latest of several quick changes', async () => {
    const { save, rerender } = mount()
    for (const n of [2, 3, 4, 5]) {
      rerender({ doc: { n } })
      await pause(400)
    }
    await pause()
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 5 }, 1)
  })

  it('does not save again just because the server filled in defaults or ordered the keys its own way', async () => {
    type Spec = { x: string; since?: string | null; resources?: string[] }
    const save = vi.fn(async (doc: Spec, version: number) => ({ doc: { resources: [], since: null, x: doc.x } as Spec, version: version + 1 })) // what the server hands back
    const { rerender } = renderHook((props: { saved: { doc: Spec; version: number }; doc: Spec }) => useAutosave<Spec>({ id: 'c1', enabled: true, save, ...props }), {
      initialProps: { saved: { doc: { x: 'theme' } as Spec, version: 1 }, doc: { x: 'theme' } as Spec },
    })
    rerender({ saved: { doc: { x: 'theme' }, version: 1 }, doc: { x: 'segment' } })
    await pause()
    expect(save).toHaveBeenCalledTimes(1)
    rerender({ saved: { doc: { resources: [], since: null, x: 'segment' }, version: 2 }, doc: { x: 'segment' } }) // the cache now holds the server's form
    await pause(10_000)
    expect(save).toHaveBeenCalledTimes(1) // no second save
  })

  it('does not send a document that is the same in content, however it was built', async () => {
    const { save, rerender, result } = mount()
    rerender({ doc: { n: 1 } }) // a new object, the same content
    await pause(5000)
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('saved')
    rerender({ doc: { n: 2 } })
    expect(result.current.status).toBe('dirty')
    rerender({ doc: { n: 1 } }) // changed back before the pause
    await pause(5000)
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('saved') // nothing to save, so it must not go on saying there is
  })

  it('has one save in flight at a time, then saves what changed meanwhile', async () => {
    let finish!: () => void
    const save = vi.fn((doc: Doc, version: number) => new Promise<{ doc: Doc; version: number }>((resolve) => (finish = () => resolve({ doc, version: version + 1 }))))
    const { rerender } = mount({ save })
    rerender({ doc: { n: 2 } })
    await pause()
    expect(save).toHaveBeenCalledTimes(1)
    rerender({ doc: { n: 3 } })
    await pause() // the pause passes while the first save is still out
    expect(save).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    await pause(10)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]).toEqual([{ n: 3 }, 2]) // on top of the first
    await act(async () => finish())
  })

  it('stops and asks when someone else saved first; nothing more is sent until the person chooses', async () => {
    const conflict = new CanvasConflict('Someone else saved this since you opened it.', 4, '2026-10-28T10:00:00Z', 'u2')
    const save = vi.fn().mockRejectedValueOnce(conflict).mockImplementation(async (doc: Doc, version: number) => ({ doc, version: version + 1 }))
    const { result, rerender } = mount({ save })
    rerender({ doc: { n: 2 } })
    await pause()
    expect(result.current.status).toBe('conflict')
    expect(result.current.conflict).toBe(conflict)
    rerender({ doc: { n: 3 } })
    await pause(10_000)
    expect(save).toHaveBeenCalledTimes(1) // no more tries while the question is open
  })

  it('keeping mine saves on top of their version', async () => {
    const save = vi.fn().mockRejectedValueOnce(new CanvasConflict('x', 4, '', null)).mockImplementation(async (doc: Doc, version: number) => ({ doc, version: version + 1 }))
    const { result, rerender } = mount({ save })
    rerender({ doc: { n: 2 } })
    await pause()
    await act(async () => result.current.keepMine())
    await pause(10)
    expect(save).toHaveBeenLastCalledWith({ n: 2 }, 4)
    expect(result.current.status).toBe('saved')
    expect(result.current.conflict).toBeNull()
  })

  it('loading theirs hands over to the caller and lifts the block', async () => {
    const save = vi.fn().mockRejectedValue(new CanvasConflict('x', 4, '', null))
    const { result, rerender, onReload } = mount({ save })
    rerender({ doc: { n: 2 } })
    await pause()
    act(() => result.current.loadTheirs())
    expect(onReload).toHaveBeenCalledOnce()
    expect(result.current.conflict).toBeNull()
    expect(result.current.status).toBe('saved')
  })

  it('reports a failed save in words, and tries again with the next change', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('The server could not be reached.')).mockImplementation(async (doc: Doc, version: number) => ({ doc, version: version + 1 }))
    const { result, rerender } = mount({ save })
    rerender({ doc: { n: 2 } })
    await pause()
    expect(result.current.status).toBe('error')
    expect(result.current.problem).toBe('The server could not be reached.')
    rerender({ doc: { n: 3 } })
    await pause()
    expect(save).toHaveBeenLastCalledWith({ n: 3 }, 1) // the failed one did not move the version
    expect(result.current.status).toBe('saved')
    expect(result.current.problem).toBeNull()
  })

  it('never saves for someone who may only look', async () => {
    const { save, result, rerender } = mount({ enabled: false })
    rerender({ doc: { n: 2 } })
    await pause(10_000)
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('readonly')
  })

  it('flush saves straight away, without waiting for the pause', async () => {
    const { save, result, rerender } = mount()
    rerender({ doc: { n: 2 } })
    await act(async () => { await result.current.flush() })
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 2 }, 1)
  })

  it('saves at once when the tab is hidden', async () => {
    const { save, rerender } = mount()
    rerender({ doc: { n: 2 } })
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 2 }, 1)
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('saves what is pending when the editor goes away', async () => {
    const { save, rerender, unmount } = mount()
    rerender({ doc: { n: 2 } })
    unmount()
    await pause(10)
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 2 }, 1)
  })

  it('takes on a newer version the caller loaded (after "load theirs")', async () => {
    const save = vi.fn(async (doc: Doc, version: number) => ({ doc, version: version + 1 }))
    const { rerender, result } = renderHook((props: { saved: { doc: Doc; version: number }; doc: Doc }) => useAutosave<Doc>({ id: 'c1', enabled: true, save, ...props }), {
      initialProps: { saved: saved1, doc: { n: 1 } },
    })
    const theirs = { doc: { n: 9 }, version: 4 }
    rerender({ saved: theirs, doc: { n: 9 } }) // the caller put their version on screen
    await pause(5000)
    expect(save).not.toHaveBeenCalled() // it matches what the server has
    rerender({ saved: theirs, doc: { n: 10 } })
    await pause()
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 10 }, 4) // built on their version, not the old one
    expect(result.current.status).toBe('saved')
  })
})
