import { describe, expect, it } from 'vitest'
import { formatDuration, frameText, layoutNodes, nodeStates, preview, replayFrames, runLabel, tokensText, GRID, type PipelineNode, type StepEvent } from './lab'

const KNOWN = ['select', 'extract', 'embed', 'cluster', 'decide']
const ev = (node: string, status: StepEvent['status'], extra: Partial<StepEvent> = {}): StepEvent => ({ node, status, ...extra })

describe('nodeStates', () => {
  it('starts every known step idle', () => {
    const s = nodeStates([], KNOWN)
    expect([...s.values()].every((x) => x.status === 'idle' && x.tokens === 0 && x.events === 0)).toBe(true)
    expect([...s.keys()]).toEqual(KNOWN)
  })

  it('moves a step from running to done and adds up tokens, time and the model', () => {
    const s = nodeStates([ev('extract', 'running'), ev('extract', 'done', { tokens: 400, latency_ms: 900, model_used: 'groq:a' }), ev('extract', 'done', { tokens: 100, latency_ms: 300, model_used: 'gemini:b' })], KNOWN).get('extract')!
    expect(s).toMatchObject({ status: 'done', tokens: 500, latencyMs: 1200, model: 'gemini:b', events: 3 })
  })

  it('does not undo a finished step when it starts again for the next source', () => {
    expect(nodeStates([ev('extract', 'done'), ev('extract', 'running')], KNOWN).get('extract')!.status).toBe('done')
  })

  it('shows a step as running until it finishes', () => {
    const s = nodeStates([ev('select', 'done'), ev('extract', 'running')], KNOWN)
    expect(s.get('select')!.status).toBe('done')
    expect(s.get('extract')!.status).toBe('running')
    expect(s.get('embed')!.status).toBe('idle')
  })

  it('keeps an error, even if the step finishes later', () => {
    expect(nodeStates([ev('cluster', 'error'), ev('cluster', 'done')], KNOWN).get('cluster')!.status).toBe('error')
  })

  it('ignores the run marker and names that are not on the canvas', () => {
    const s = nodeStates([ev('run', 'running'), ev('mystery', 'done')], KNOWN)
    expect(s.has('run')).toBe(false)
    expect(s.size).toBe(KNOWN.length)
  })
})

describe('replay', () => {
  it('keeps only canvas events, in order', () => {
    const events = [ev('run', 'running'), ev('select', 'done'), ev('extract', 'running'), ev('run', 'done')]
    expect(replayFrames(events, KNOWN).map((e) => e.node)).toEqual(['select', 'extract'])
  })

  it('describes a frame in words', () => {
    const labels = { extract: 'Extract' }
    expect(frameText(ev('extract', 'running'), labels)).toBe('Extract is working')
    expect(frameText(ev('extract', 'done'), labels)).toBe('Extract finished')
    expect(frameText(ev('extract', 'error'), labels)).toBe('Extract failed')
    expect(frameText(undefined, labels)).toBe('Nothing has happened yet')
  })
})

describe('layoutNodes', () => {
  const node = (id: string, extra: Partial<PipelineNode> = {}): PipelineNode => ({ id, label: id, kind: 'code', description: '', virtual: false, parent: null, ...extra })

  it('puts steps in a row in order, and a virtual step below its parent', () => {
    const placed = layoutNodes([node('select'), node('cluster'), node('decide', { virtual: true, parent: 'cluster' }), node('score')])
    expect(Object.fromEntries(placed.map((p) => [p.id, [p.x, p.y]]))).toEqual({
      select: [0, 0], cluster: [GRID.stepX, 0], decide: [GRID.stepX, GRID.stepY], score: [GRID.stepX * 2, 0],
    })
  })

  it('treats a virtual step whose parent is missing as an ordinary step', () => {
    expect(layoutNodes([node('decide', { virtual: true, parent: 'cluster' })])).toEqual([{ id: 'decide', x: 0, y: 0 }])
  })
})

describe('formatting', () => {
  it('formats durations and tokens', () => {
    expect(formatDuration(340)).toBe('340 ms')
    expect(formatDuration(1234)).toBe('1.2 s')
    expect(tokensText(1)).toBe('1 token')
    expect(tokensText(3200)).toBe(`${(3200).toLocaleString()} tokens`)
  })

  it('cuts long values and says so', () => {
    expect(preview({ a: 1 })).toEqual({ text: '{\n  "a": 1\n}', truncated: false })
    expect(preview('short')).toEqual({ text: 'short', truncated: false })
    expect(preview(null)).toEqual({ text: '', truncated: false })
    const long = preview('x'.repeat(2000), 100)
    expect(long.truncated).toBe(true)
    expect(long.text.length).toBeLessThanOrEqual(101)
  })

  it('labels a run with its time, status and tokens', () => {
    const label = runLabel({ run_id: 'r', started_at: '2026-10-25T14:05:00Z', last_event_at: '2026-10-25T14:06:00Z', tokens: 3200, events: 20, status: 'done' })
    expect(label).toContain('done')
    expect(label).toContain('tokens')
  })
})
