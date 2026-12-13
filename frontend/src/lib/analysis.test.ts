import { describe, expect, it, vi } from 'vitest'
import { runAnalysis, type Follow } from './analysis'
import { ApiError } from './errors'
import type { SseEvent } from './sse'
import type { RunSummary } from './vaultLogic'

const summary = (patch: Partial<RunSummary> = {}): RunSummary => ({ selected: 5, analysed: 5, insights: 10, themed: 10, new_themes: 1, roadmap_created: 1, roadmap_updated: 0, failed: 0, errors: [], remaining: 0, ...patch })

/** A stream function that plays one scripted list of events per call. */
function scripted(...batches: SseEvent[][]) {
  let call = 0
  return vi.fn(async function* () {
    const events = batches[call++] ?? []
    for (const e of events) yield e
  })
}
const trace = (node: string, status = 'running') => ({ event: 'trace', data: { node, status } })

describe('runAnalysis', () => {
  it('runs one batch, reports each step and the summary', async () => {
    const stream = scripted([{ event: 'run', data: { run_id: 'r' } }, trace('extract'), trace('extract', 'done'), { event: 'summary', data: summary() }])
    const steps: string[] = []
    const out = await runAnalysis('c1', { onTrace: (e) => steps.push(`${e.node}:${e.status}`) }, undefined, stream)
    expect(steps).toEqual(['extract:running', 'extract:done'])
    expect(out).toMatchObject({ batches: 1, stopped: 'finished', summary: { analysed: 5, insights: 10 } })
    expect(stream).toHaveBeenCalledWith('/api/v1/analyze', { campaign_id: 'c1' }, undefined)
  })

  it('can be limited to some sources, with its own settings and the workflow node that asked, and says so in every request', async () => {
    const stream = scripted([{ event: 'summary', data: summary({ remaining: 1 }) }], [{ event: 'summary', data: summary({ remaining: 0 }) }])
    const scope = { resourceIds: ['r1', 'r2'], options: { join_similarity: 0.9, roadmap: false }, origin: { workflow_id: 'w1', node_id: 'analyse-1' } }
    await runAnalysis('c1', {}, undefined, stream, scope)
    const body = { campaign_id: 'c1', resource_ids: ['r1', 'r2'], options: { join_similarity: 0.9, roadmap: false }, origin: { workflow_id: 'w1', node_id: 'analyse-1' } }
    expect(stream.mock.calls.map((c) => (c as unknown[])[1])).toEqual([body, body]) // every batch carries the same scope
  })

  it('sends nothing extra when no scope is given', async () => {
    const stream = scripted([{ event: 'summary', data: summary() }])
    await runAnalysis('c1', {}, undefined, stream, {})
    expect((stream.mock.calls[0] as unknown[])[1]).toEqual({ campaign_id: 'c1' })
  })

  it('asks again while sources remain and adds the batches up', async () => {
    const stream = scripted([{ event: 'summary', data: summary({ remaining: 4 }) }], [{ event: 'summary', data: summary({ analysed: 4, insights: 7, remaining: 0 }) }])
    const batches: number[] = []
    const out = await runAnalysis('c1', { onBatch: (_s, b) => batches.push(b) }, undefined, stream)
    expect(stream).toHaveBeenCalledTimes(2)
    expect(batches).toEqual([1, 2])
    expect(out).toMatchObject({ batches: 2, stopped: 'finished', summary: { analysed: 9, insights: 17, remaining: 0 } })
  })

  it('stops, instead of looping, when a batch gets nowhere', async () => {
    const stuck = summary({ analysed: 0, failed: 3, remaining: 3, errors: [{ resource_id: 'x', stage: 'extract', error: 'unreadable' }] })
    const stream = scripted([{ event: 'summary', data: stuck }], [{ event: 'summary', data: stuck }])
    const out = await runAnalysis('c1', {}, undefined, stream)
    expect(stream).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ stopped: 'stuck', summary: { failed: 3, remaining: 3 } })
    expect(out.summary.errors[0].error).toBe('unreadable')
  })

  it('stops at the batch limit', async () => {
    const stream = vi.fn(async function* () { yield { event: 'summary', data: summary({ remaining: 9 }) } })
    const out = await runAnalysis('c1', {}, undefined, stream)
    expect(out.stopped).toBe('limit')
    expect(out.batches).toBe(25)
  })

  it('throws the server message when the run fails', async () => {
    const stream = scripted([{ event: 'error', data: { message: 'The analysis failed. Resources that were not finished will be picked up by the next run.' } }])
    await expect(runAnalysis('c1', {}, undefined, stream)).rejects.toThrow('Resources that were not finished')
  })

  it('says so when the connection closes with no summary', async () => {
    await expect(runAnalysis('c1', {}, undefined, scripted([trace('extract')]))).rejects.toThrow('connection closed before the analysis finished')
  })

  it('lets a refused request (already running, rate limited) through unchanged', async () => {
    const refused = { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('An analysis is already running for this campaign')) }) }
    const stream = vi.fn(() => refused as unknown as AsyncGenerator<SseEvent>)
    await expect(runAnalysis('c1', {}, undefined, stream)).rejects.toThrow('already running')
  })

  it('does not start another batch once cancelled', async () => {
    const controller = new AbortController()
    const stream = scripted([{ event: 'summary', data: summary({ remaining: 4 }) }], [{ event: 'summary', data: summary() }])
    const out = await runAnalysis('c1', { onBatch: () => controller.abort() }, controller.signal, stream)
    expect(stream).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ stopped: 'cancelled', batches: 1 })
  })

  describe('when the connection drops after the run has started', () => {
    const ev = (node: string, status: 'running' | 'done' | 'error', output: unknown = null) => ({ node, status, model_used: null, prompt: null, input: null, output, tokens: null, latency_ms: null, created_at: '2026-12-13T00:00:00Z' })
    const record = (status: string, events: ReturnType<typeof ev>[]) => ({ run_id: 'r', status, tokens: 0, events })
    const started = [{ event: 'run', data: { run_id: 'r' } }, { event: 'trace', data: { node: 'run', status: 'running' } }, trace('extract')]
    /** A follower that hands back one scripted record per poll, with no wait between polls. */
    const follower = (...records: (ReturnType<typeof record> | Error)[]) => {
      const fetchRun = vi.fn(async () => {
        const next = records.shift()!
        if (next instanceof Error) throw next
        return next
      })
      return { fetchRun, pollMs: 0, maxMs: 60_000 } satisfies Follow
    }

    it('follows the run through its record, replays only the steps not seen yet and returns its summary', async () => {
      const follow = follower(
        record('running', [ev('extract', 'done')]),
        record('done', [ev('score', 'running'), ev('score', 'done'), ev('run', 'done', summary({ insights: 6 }))]),
      )
      const steps: string[] = []
      const followed: number[] = []
      const out = await runAnalysis('c1', { onTrace: (e) => steps.push(`${e.node}:${e.status}`), onFollow: (b) => followed.push(b) }, undefined, scripted(started), {}, follow)
      expect(followed).toEqual([1])
      expect(steps).toEqual(['run:running', 'extract:running', 'extract:done', 'score:running', 'score:done', 'run:done'])
      expect(follow.fetchRun.mock.calls.map((c) => (c as unknown[]).slice(0, 2))).toEqual([['r', 2], ['r', 3]]) // only events not seen yet
      expect(out).toMatchObject({ stopped: 'finished', summary: { insights: 6 } })
    })

    it('also follows when the stream breaks with a network error, then goes on to the next batch', async () => {
      let call = 0
      const stream = vi.fn(async function* () {
        if (call++ === 0) {
          for (const e of started) yield e
          throw new TypeError('network error')
        }
        yield { event: 'summary', data: summary({ remaining: 0 }) }
      })
      const follow = follower(record('done', [ev('run', 'done', summary({ remaining: 3 }))]))
      const out = await runAnalysis('c1', {}, undefined, stream, {}, follow)
      expect(stream).toHaveBeenCalledTimes(2)
      expect(out).toMatchObject({ batches: 2, stopped: 'finished', summary: { analysed: 10 } })
    })

    it('reads the whole record once when the stream had already brought the end marker', async () => {
      const ended = [...started, { event: 'trace', data: { node: 'run', status: 'done' } }] // and then no summary
      const follow = follower(record('done', []), record('done', [ev('run', 'running'), ev('extract', 'running'), ev('run', 'done', summary({ insights: 4 }))]))
      await expect(runAnalysis('c1', {}, undefined, scripted(ended), {}, follow)).resolves.toMatchObject({ summary: { insights: 4 } })
      expect(follow.fetchRun.mock.calls.map((c) => (c as unknown[])[1])).toEqual([3, 0])
    })

    it('can follow a run the server already has going, then carry on with the next batches itself', async () => {
      const follow = follower(record('done', [ev('run', 'running'), ev('extract', 'running'), ev('extract', 'done'), ev('run', 'done', summary({ remaining: 2 }))]))
      const stream = scripted([{ event: 'summary', data: summary({ analysed: 2, remaining: 0 }) }])
      const steps: string[] = []
      const followed = vi.fn()
      const out = await runAnalysis('c1', { onTrace: (e) => steps.push(`${e.node}:${e.status}`), onFollow: followed }, undefined, stream, { resourceIds: ['a', 'b'], resume: 'r' }, follow)
      expect(follow.fetchRun.mock.calls.map((c) => (c as unknown[]).slice(0, 2))).toEqual([['r', 0]]) // replayed from the start
      expect(steps).toEqual(['run:running', 'extract:running', 'extract:done', 'run:done'])
      expect(followed).not.toHaveBeenCalled() // nothing dropped: it was simply already going
      expect(stream).toHaveBeenCalledTimes(1)
      expect((stream.mock.calls[0] as unknown[])[1]).toEqual({ campaign_id: 'c1', resource_ids: ['a', 'b'] }) // resume is not sent
      expect(out).toMatchObject({ batches: 2, stopped: 'finished', summary: { analysed: 7 } })
    })

    it('follows the next batch too when the page that started the run asked for it first', async () => {
      const follow = {
        ...follower(
          record('done', [ev('run', 'running'), ev('run', 'done', summary({ remaining: 2 }))]),
          record('done', [ev('run', 'running'), ev('run', 'done', summary({ analysed: 2, remaining: 0 }))]),
        ),
        findLive: vi.fn(async () => ({ runId: 'r2', total: 2 })),
      }
      const refused = vi.fn(async function* (): AsyncGenerator<SseEvent> {
        yield* []
        throw new ApiError(409, 'An analysis is already running for this campaign')
      })
      const out = await runAnalysis('c1', {}, undefined, refused, { resume: 'r1' }, follow)
      expect(follow.findLive).toHaveBeenCalledWith('c1')
      expect(follow.fetchRun.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['r1', 'r2'])
      expect(out).toMatchObject({ batches: 2, stopped: 'finished', summary: { analysed: 7 } })
    })

    it('still reports "already running" to a page that started its own run', async () => {
      const follow = { ...follower(), findLive: vi.fn() }
      const refused = vi.fn(async function* (): AsyncGenerator<SseEvent> {
        yield* []
        throw new ApiError(409, 'An analysis is already running for this campaign')
      })
      await expect(runAnalysis('c1', {}, undefined, refused, {}, follow)).rejects.toThrow('already running')
      expect(follow.findLive).not.toHaveBeenCalled()
    })

    it('rides out a failed poll or two', async () => {
      const follow = follower(new TypeError('offline'), record('done', [ev('run', 'done', summary())]))
      await expect(runAnalysis('c1', {}, undefined, scripted(started), {}, follow)).resolves.toMatchObject({ stopped: 'finished' })
    })

    it('gives up after three failed polls in a row', async () => {
      const follow = follower(new TypeError('offline'), new TypeError('offline'), new TypeError('still offline'))
      await expect(runAnalysis('c1', {}, undefined, scripted(started), {}, follow)).rejects.toThrow('still offline')
    })

    it('reports a run that failed on the server', async () => {
      const follow = follower(record('error', [ev('run', 'error', { error: 'boom' })]))
      await expect(runAnalysis('c1', {}, undefined, scripted(started), {}, follow)).rejects.toThrow('Resources that were not finished will be picked up by the next run')
    })

    it('reports a run that went silent', async () => {
      const follow = follower(record('stale', []))
      await expect(runAnalysis('c1', {}, undefined, scripted(started), {}, follow)).rejects.toThrow('stopped before it finished')
    })

    it('does not follow a run whose server reported an error, or a request refused before it started', async () => {
      const follow = follower()
      const failed = scripted([...started, { event: 'error', data: { message: 'The analysis failed.' } }])
      await expect(runAnalysis('c1', {}, undefined, failed, {}, follow)).rejects.toThrow('The analysis failed.')
      const refused = vi.fn(async function* (): AsyncGenerator<SseEvent> {
        yield* [] // a refused request ends before its first event
        throw new ApiError(409, 'An analysis is already running for this campaign')
      })
      await expect(runAnalysis('c1', {}, undefined, refused, {}, follow)).rejects.toThrow('already running')
      expect(follow.fetchRun).not.toHaveBeenCalled()
    })

    it('stops following when the user stops the run', async () => {
      const controller = new AbortController()
      const follow = { fetchRun: vi.fn(), pollMs: 10_000, maxMs: 60_000 }
      const out = runAnalysis('c1', { onFollow: () => controller.abort(new DOMException('Stopped', 'AbortError')) }, controller.signal, scripted(started), {}, follow)
      await expect(out).rejects.toThrow('Stopped')
      expect(follow.fetchRun).not.toHaveBeenCalled()
    })
  })
})
