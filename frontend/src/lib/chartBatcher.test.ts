import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBatcher, useDebounced } from './chartBatcher'
import type { ChartResult, ChartSpec } from './charts'

const spec = (x: string) => ({ type: 'bar', x, y: 'insights', filters: [], limit: 12 }) as unknown as ChartSpec
const result = (label: string): ChartResult => ({ x: [label], series: [], measure: 'm' })

describe('createBatcher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('sends the charts asked for within a moment as one request and hands each its own result', async () => {
    const fetchBatch = vi.fn(async (_c: string, specs: ChartSpec[]) => specs.map((s) => result(s.x)))
    const run = createBatcher(fetchBatch)
    const first = run('c1', spec('theme'))
    const second = run('c1', spec('segment'))
    const third = run('c1', spec('week'))
    expect(fetchBatch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20)
    expect(fetchBatch).toHaveBeenCalledOnce()
    expect(fetchBatch.mock.calls[0][1].map((s) => s.x)).toEqual(['theme', 'segment', 'week'])
    expect((await first).x).toEqual(['theme'])
    expect((await second).x).toEqual(['segment'])
    expect((await third).x).toEqual(['week'])
  })

  it('splits more than the most one request may carry', async () => {
    const fetchBatch = vi.fn(async (_c: string, specs: ChartSpec[]) => specs.map((s) => result(s.x)))
    const run = createBatcher(fetchBatch, 16, 3)
    const all = Array.from({ length: 7 }, (_, i) => run('c1', spec(`x${i}`)))
    await vi.advanceTimersByTimeAsync(20)
    expect(fetchBatch.mock.calls.map((c) => c[1].length)).toEqual([3, 3, 1])
    expect((await Promise.all(all)).map((r) => r.x[0])).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6']) // each still gets its own
  })

  it('keeps different campaigns apart', async () => {
    const fetchBatch = vi.fn(async (_c: string, specs: ChartSpec[]) => specs.map((s) => result(s.x)))
    const run = createBatcher(fetchBatch)
    void run('c1', spec('a'))
    void run('c2', spec('b'))
    await vi.advanceTimersByTimeAsync(20)
    expect(fetchBatch.mock.calls.map((c) => [c[0], c[1].length])).toEqual([['c1', 1], ['c2', 1]])
  })

  it('starts a new batch for charts asked for later', async () => {
    const fetchBatch = vi.fn(async (_c: string, specs: ChartSpec[]) => specs.map((s) => result(s.x)))
    const run = createBatcher(fetchBatch)
    void run('c1', spec('a'))
    await vi.advanceTimersByTimeAsync(20)
    void run('c1', spec('b'))
    await vi.advanceTimersByTimeAsync(20)
    expect(fetchBatch).toHaveBeenCalledTimes(2)
  })

  it('fails every chart in a batch that fails, each with the error', async () => {
    const run = createBatcher(vi.fn(async () => { throw new Error('The server is busy.') }))
    const a = run('c1', spec('a'))
    const b = run('c1', spec('b'))
    const settled = Promise.allSettled([a, b])
    await vi.advanceTimersByTimeAsync(20)
    expect((await settled).map((s) => (s.status === 'rejected' ? (s.reason as Error).message : 'ok'))).toEqual(['The server is busy.', 'The server is busy.'])
  })

  it('fails a chart the server sent nothing back for, rather than leaving it loading for ever', async () => {
    const run = createBatcher(vi.fn(async () => [result('only one')]))
    const a = run('c1', spec('a'))
    const b = run('c1', spec('b'))
    const settled = Promise.allSettled([a, b])
    await vi.advanceTimersByTimeAsync(20)
    const [first, second] = await settled
    expect(first.status).toBe('fulfilled')
    expect(second).toMatchObject({ status: 'rejected' })
  })
})

describe('useDebounced', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('starts with the first value and follows later ones after a pause', async () => {
    const { result: r, rerender } = renderHook(({ v }) => useDebounced(v, 250), { initialProps: { v: 'a' } })
    expect(r.current).toBe('a')
    rerender({ v: 'b' })
    expect(r.current).toBe('a')
    await act(async () => { await vi.advanceTimersByTimeAsync(249) })
    expect(r.current).toBe('a')
    await act(async () => { await vi.advanceTimersByTimeAsync(2) })
    expect(r.current).toBe('b')
  })

  it('waits for the changes to stop', async () => {
    const { result: r, rerender } = renderHook(({ v }) => useDebounced(v, 250), { initialProps: { v: 1 } })
    for (const v of [2, 3, 4]) {
      rerender({ v })
      await act(async () => { await vi.advanceTimersByTimeAsync(200) })
    }
    expect(r.current).toBe(1) // never paused for 250 ms
    await act(async () => { await vi.advanceTimersByTimeAsync(60) })
    expect(r.current).toBe(4)
  })
})
