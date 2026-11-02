import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('./api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))
const saved = vi.hoisted(() => ({ downloadText: vi.fn() }))
vi.mock('./download', () => saved)

import { exportCanvas, readCanvasFile } from './canvasFiles'

const file = (name: string, content: unknown) => new File([typeof content === 'string' ? content : JSON.stringify(content)], name)
const flow = { format: 'synapsed.workflow', format_version: 1, name: 'Restaurant smell report', exported_at: '2026-11-02T00:00:00Z', doc: { v: 1, nodes: [{ id: 'a' }, { id: 'b' }], edges: [] } }
const board = { format: 'synapsed.dashboard', format_version: 1, name: 'Board', doc: { v: 1, page: {}, tiles: [{ id: 't' }] } }

beforeEach(() => {
  http.GET.mockReset()
  saved.downloadText.mockReset()
})

describe('reading a file to import', () => {
  it('tells a workflow from a dashboard and counts what is in it', async () => {
    const a = await readCanvasFile(file('smell.synfl', flow))
    expect(a).toMatchObject({ kind: 'workflow', name: 'Restaurant smell report', items: 2, fileName: 'smell.synfl', exportedAt: '2026-11-02T00:00:00Z' })
    expect(await readCanvasFile(file('b.synds', board))).toMatchObject({ kind: 'dashboard', items: 1 })
  })

  it('names it after the file when the file has no name', async () => {
    const read = await readCanvasFile(file('my-flow.synfl', { ...flow, name: '  ' }))
    expect(read.name).toBe('my-flow')
  })

  it.each([
    ['notes.txt', flow, 'Choose a .synfl'],
    ['bad.synfl', '{ not json', 'could not be read'],
    ['other.synfl', { format: 'something.else', doc: {} }, 'not a Synapsed'],
    ['wrong.synds', flow, 'ends differently'],
  ])('refuses %s with a sentence saying why', async (name, content, text) => {
    await expect(readCanvasFile(file(name, content))).rejects.toThrow(text)
  })

  it('refuses a file over the size limit before reading it', async () => {
    await expect(readCanvasFile(file('big.synfl', 'x'.repeat(300 * 1024)))).rejects.toThrow('too large')
  })
})

describe('exporting', () => {
  it('downloads the server file as .synfl or .synds, named after the canvas', async () => {
    http.GET.mockResolvedValue({ data: flow })
    await expect(exportCanvas('w1', 'workflow', 'Main')).resolves.toBe('restaurant-smell-report.synfl')
    const [name, text, mime] = saved.downloadText.mock.calls[0]
    expect(name).toBe('restaurant-smell-report.synfl')
    expect(JSON.parse(text)).toEqual(flow)
    expect(mime).toBe('application/json')
    http.GET.mockResolvedValue({ data: { ...board, name: '' } })
    await expect(exportCanvas('d1', 'dashboard', 'My board')).resolves.toBe('my-board.synds')
  })

  it('passes on the error when the server refuses', async () => {
    http.GET.mockResolvedValue({ error: { detail: 'Canvas not found' } })
    await expect(exportCanvas('x', 'workflow', 'Main')).rejects.toThrow('Canvas not found')
    expect(saved.downloadText).not.toHaveBeenCalled()
  })
})
