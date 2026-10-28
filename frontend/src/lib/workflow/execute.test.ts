import { describe, expect, it, vi } from 'vitest'
import type { Source } from '../vaultLogic'
import { runWorkflow, IDLE, type Deps, type NodeState, type RunOutcome } from './execute'
import { addNode, connect, setConfig, setInput } from './edit'
import type { Doc } from './registry'
import { filterSlice, sliceSpec, sourceSlice } from './slice'
import { STARTER } from './starter'

const source = (id: string, over: Partial<Source> = {}): Source => ({ id, title: id, source_type: 'interview', language: 'en', status: 'approved', analyzed_at: null, segment_id: null, ...over }) as Source
const SOURCES = [source('r1', { analyzed_at: '2026-10-01T00:00:00Z' }), source('r2'), source('r3', { language: 'ms', segment_id: 's1' }), source('r4', { status: 'staged' })]

const summary = (over = {}) => ({ selected: 2, analysed: 2, insights: 5, themed: 5, new_themes: 1, roadmap_created: 1, roadmap_updated: 0, failed: 0, errors: [], remaining: 0, ...over })
const chart = (name: string) => ({ x: ['A', 'B'], series: [{ name, values: [3, 1] }] })

function fakes(over: Partial<Deps> = {}) {
  const calls = { analyse: [] as { ids: string[]; origin?: unknown; options?: unknown }[], charts: [] as unknown[][], roadmap: 0, forecast: 0, whatif: 0, forecastBodies: [] as Record<string, unknown>[], whatifBodies: [] as Record<string, unknown>[] }
  const deps: Deps = {
    sources: async () => SOURCES,
    themes: async () => [{ id: 't1', label: 'Exports', business_impact: 80.4, frequency: 3 }, { id: 't2', label: 'Approvals', business_impact: 41.2, frequency: 5 }],
    analyse: async ({ ids, origin, options }) => {
      calls.analyse.push({ ids, origin, options })
      return { summary: summary({ selected: ids.length, analysed: ids.length }) as never, batches: 1, stopped: 'finished' }
    },
    charts: async (specs) => {
      calls.charts.push(specs)
      return specs.map((s) => chart(String(s.title ?? s.x))) as never
    },
    roadmap: async () => {
      calls.roadmap++
      return [{ id: 'i1', title: 'Better exports', horizon: 'now', theme: 'Exports', ice_score: 90 }, { id: 'i2', title: 'Later thing', horizon: 'later', theme: 'Other', ice_score: 10 }] as never
    },
    forecast: async (body) => {
      calls.forecast++
      calls.forecastBodies.push(body as never)
      return { series: [], forecast: null } as never
    },
    whatif: async (body) => {
      calls.whatif++
      calls.whatifBodies.push(body as never)
      return { themes: [] } as never
    },
    refresh: vi.fn(),
    ...over,
  }
  return { deps, calls }
}

/** Run a workflow and collect each node's final state (and the order states changed in). */
async function run(doc: Doc, deps: Deps, opts: { preview?: boolean; signal?: AbortSignal; workflowId?: string | null } = {}) {
  const states = new Map<string, NodeState>()
  const history: string[] = []
  const outcome: RunOutcome = await runWorkflow(doc, deps, {
    workflowId: opts.workflowId === undefined ? 'wf-1' : opts.workflowId,
    preview: opts.preview,
    signal: opts.signal ?? new AbortController().signal,
    update: (id, patch) => {
      const next = patch(states.get(id) ?? IDLE)
      if (next.status !== (states.get(id) ?? IDLE).status) history.push(`${id}:${next.status}`)
      states.set(id, next)
    },
  })
  return { outcome, states, history, status: (id: string) => states.get(id)?.status }
}

describe('running the starter workflow', () => {
  it('analyses only what is new, names the workflow node that started it, and finishes every node', async () => {
    const { deps, calls } = fakes()
    const r = await run(STARTER, deps)
    expect(r.outcome).toBe('done')
    expect(calls.analyse).toHaveLength(1)
    expect(calls.analyse[0].ids).toEqual(['r2', 'r3']) // r1 was analysed earlier; r4 is still staged
    expect(calls.analyse[0].origin).toEqual({ workflow_id: 'wf-1', node_id: 'analyse-1' })
    for (const n of STARTER.nodes) expect(r.status(n.id), n.id).toBe('done')
    expect(deps.refresh).toHaveBeenCalled()
  })

  it('says what was left out of the Source', async () => {
    const r = await run(STARTER, fakes().deps)
    expect(r.states.get('source-1')!.log.join(' ')).toMatch(/1 source still waiting for approval/)
    expect(r.states.get('source-1')!.result).toMatchObject({ kind: 'slice', count: 3 })
  })

  it('answers the whole-campaign themes from the stored theme scores, with no query, and sends only the chart', async () => {
    const { deps, calls } = fakes()
    const r = await run(STARTER, deps)
    expect(calls.charts).toHaveLength(1)
    expect(calls.charts[0]).toHaveLength(1) // just the chart: the theme scores are already known
    expect(r.states.get('themes-1')!.result).toEqual({
      kind: 'themes', measure: 'impact', unit: 'impact',
      rows: [{ label: 'Exports', mentions: 3, value: 80 }, { label: 'Approvals', mentions: 5, value: 41 }], // whole numbers, ranked by impact
    })
    expect(calls.roadmap).toBe(1)
    expect(calls.forecast).toBe(1)
  })

  it('can rank the whole-campaign themes by mentions instead', async () => {
    const r = await run(setConfig(STARTER, 'themes-1', { limit: 8, measure: 'insights' }), fakes().deps)
    const result = r.states.get('themes-1')!.result as { rows: { label: string; value: number }[]; unit: string }
    expect(result.unit).toBe('mentions')
    expect(result.rows.map((x) => [x.label, x.value])).toEqual([['Approvals', 5], ['Exports', 3]])
  })

  it('for a chosen set of sources counts weighted pain points, and sends the theme query with the chart as one batch', async () => {
    const some = setConfig(STARTER, 'source-1', { mode: 'pick', resource_ids: ['r2'], segment_ids: [], source_types: [], languages: [] })
    const seen: unknown[][] = []
    const { deps } = fakes({
      charts: async (specs) => {
        seen.push(specs)
        return specs.map((x) => (x.x === 'theme' ? { x: ['Exports'], series: [{ name: 'w', values: [57.6] }] } : chart('c'))) as never
      },
    })
    const r = await run(some, deps)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toHaveLength(2)
    expect(r.states.get('themes-1')!.result).toMatchObject({ unit: 'weighted', rows: [{ label: 'Exports', value: 58 }] })
  })

  it('keeps the roadmap to the themes that fed it', async () => {
    const r = await run(STARTER, fakes({ themes: async () => [{ id: 't1', label: 'Exports', business_impact: 90, frequency: 4 }] }).deps)
    const result = r.states.get('roadmap-1')!.result
    expect(result).toMatchObject({ kind: 'roadmap' })
    expect((result as { items: { title: string }[] }).items.map((i) => i.title)).toEqual(['Better exports'])
  })
})

describe('analysis', () => {
  it('is skipped, without stopping what follows, when everything here was analysed earlier', async () => {
    const { deps, calls } = fakes({ sources: async () => SOURCES.map((s) => ({ ...s, analyzed_at: '2026-10-01T00:00:00Z' })) })
    const r = await run(STARTER, deps)
    expect(calls.analyse).toHaveLength(0)
    expect(r.status('analyse-1')).toBe('skipped')
    expect(r.states.get('analyse-1')!.log.join(' ')).toMatch(/3 sources here were analysed earlier/)
    expect(r.status('themes-1')).toBe('done')
    expect(r.outcome).toBe('done')
  })

  it('runs one at a time, however many Analyse nodes there are', async () => {
    let active = 0
    let most = 0
    const slow: Deps['analyse'] = async () => {
      active++
      most = Math.max(most, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return { summary: summary() as never, batches: 1, stopped: 'finished' }
    }
    let doc: Doc = STARTER
    doc = addNode(doc, 'analyse', { x: 0, y: 700 }).doc
    doc = connect(doc, { source: 'source-1', target: 'analyse-2' })
    const { deps } = fakes({ analyse: slow })
    await run(doc, deps)
    expect(most).toBe(1)
  })

  it('uses the settings on the node, and leaves out the ones left at their default', async () => {
    const { deps, calls } = fakes()
    await run(setConfig(STARTER, 'analyse-1', { join_similarity: 0.9, new_similarity: null, agent_max_steps: 0, batch_size: null, roadmap: false }), deps)
    expect(calls.analyse[0].options).toEqual({ roadmap: false, join_similarity: 0.9, agent_max_steps: 0 })
  })

  it('marks everything after a failed node skipped, and says why', async () => {
    const { deps, calls } = fakes({ analyse: async () => { throw new Error('Another analysis is already running.') } })
    const r = await run(STARTER, deps)
    expect(r.outcome).toBe('failed')
    expect(r.status('source-1')).toBe('done')
    expect(r.status('analyse-1')).toBe('error')
    expect(r.states.get('analyse-1')!.message).toBe('Another analysis is already running.')
    for (const id of ['themes-1', 'chart-1', 'forecast-1', 'roadmap-1']) expect(r.status(id), id).toBe('skipped')
    expect(calls.charts).toHaveLength(0)
    expect(calls.roadmap + calls.forecast).toBe(0)
  })

  it('a failed output does not stop its neighbours', async () => {
    const { deps } = fakes({ forecast: async () => { throw new Error('No history yet.') } })
    const r = await run(STARTER, deps)
    expect(r.status('forecast-1')).toBe('error')
    expect(r.status('chart-1')).toBe('done')
    expect(r.status('roadmap-1')).toBe('done')
    expect(r.outcome).toBe('failed')
  })
})

describe('stopping', () => {
  it('abandons the rest, marking whatever had not finished as stopped', async () => {
    const stop = new AbortController()
    const { deps, calls } = fakes({
      analyse: async () => {
        stop.abort()
        throw new Error('aborted')
      },
    })
    const r = await run(STARTER, deps, { signal: stop.signal })
    expect(r.outcome).toBe('stopped')
    expect(r.status('source-1')).toBe('done')
    for (const id of ['analyse-1', 'themes-1', 'chart-1', 'roadmap-1', 'forecast-1']) {
      expect(r.status(id), id).toBe('skipped')
      expect(r.states.get(id)!.message).toBe('Stopped.')
    }
    expect(calls.charts).toHaveLength(0)
  })
})

describe('what a slice covers', () => {
  it('never asks about the whole campaign when the slice is empty', async () => {
    const none = setConfig(STARTER, 'source-1', { mode: 'filter', resource_ids: [], segment_ids: [], source_types: ['survey'], languages: [] })
    const { deps, calls } = fakes()
    const r = await run(none, deps)
    expect(calls.charts).toHaveLength(0)
    expect(calls.analyse).toHaveLength(0)
    expect(r.status('chart-1')).toBe('done')
    expect(r.states.get('chart-1')!.message).toBe('Nothing to show')
  })

  it('limits charts to the slice, but not when the slice is every approved source', async () => {
    const some = setConfig(STARTER, 'source-1', { mode: 'pick', resource_ids: ['r2'], segment_ids: [], source_types: [], languages: [] })
    const a = fakes()
    await run(some, a.deps)
    expect((a.calls.charts[0][0] as { resources: string[] }).resources).toEqual(['r2'])
    const b = fakes()
    await run(STARTER, b.deps)
    expect((b.calls.charts[0][0] as { resources: string[] }).resources).toEqual([])
  })

  it('is refused with a reason rather than silently cut, past what a query can be limited to', () => {
    const big = { ids: Array.from({ length: 201 }, (_, i) => `x${i}`), filters: [], since: null, until: null }
    expect(sliceSpec({ type: 'bar', x: 'theme', y: 'insights', limit: 8 }, big, 500)).toMatchObject({ error: expect.stringMatching(/up to 200/) })
  })

  it('applies a Filter node: sources narrowed, pain-point rules and dates carried on', () => {
    const base = sourceSlice(undefined, SOURCES)
    expect(base.ids).toEqual(['r1', 'r2', 'r3'])
    const f = filterSlice(base, { languages: ['ms'], sentiments: ['negative'], severities: [4, 5], theme_ids: ['t1'], since: '2026-10-05', until: null, segment_ids: [], source_types: [], kinds: [] }, SOURCES, (id) => (id === 't1' ? 'Exports' : undefined))
    expect(f.ids).toEqual(['r3'])
    expect(f.filters).toEqual([{ field: 'sentiment', values: ['negative'] }, { field: 'severity', values: ['4', '5'] }, { field: 'theme', values: ['exports'] }])
    expect(f.since).toBe('2026-10-05')
    // two filters that exclude each other match nothing, and so ask nothing
    const g = filterSlice(f, { sentiments: ['positive'], segment_ids: [], source_types: [], languages: [], kinds: [], severities: [], theme_ids: [] }, SOURCES, () => undefined)
    expect(sliceSpec({ type: 'bar', x: 'theme', y: 'insights', limit: 8 }, g, 3)).toBeNull()
  })
})

describe('the other ways of starting', () => {
  it('refuses a workflow with problems, without touching anything', async () => {
    const { deps, calls } = fakes()
    const broken = addNode(STARTER, 'filter', { x: 0, y: 0 }).doc // a Filter with no input
    const r = await run(broken, deps)
    expect(r.outcome).toBe('invalid')
    expect(calls.analyse.length + calls.charts.length + calls.roadmap).toBe(0)
    expect(r.states.size).toBe(0)
  })

  it('previews what is already there: no analysis, forecast or what-if', async () => {
    const { deps, calls } = fakes()
    const r = await run(STARTER, deps, { preview: true })
    expect(calls.analyse).toHaveLength(0)
    expect(calls.forecast + calls.whatif).toBe(0)
    expect(r.status('analyse-1')).toBe('skipped')
    expect(r.status('forecast-1')).toBe('idle')
    expect(r.status('themes-1')).toBe('done')
    expect(r.status('chart-1')).toBe('done')
  })

  it('leaves out the workflow link when the workflow has not been saved yet', async () => {
    const { deps, calls } = fakes()
    await run(STARTER, deps, { workflowId: null })
    expect(calls.analyse[0].origin).toBeUndefined()
  })

  it('reports a failure to even start as every node skipped', async () => {
    const r = await run(STARTER, fakes({ sources: async () => { throw new Error('Offline') } }).deps)
    expect(r.outcome).toBe('failed')
    expect(r.states.get('source-1')!.message).toMatch(/Offline/)
  })
})

describe('following the sources that reach a node', () => {
  const pick = (ids: string[]) => ({ mode: 'pick' as const, resource_ids: ids, segment_ids: [], source_types: [], languages: [] })
  /** The starter with a What-if node fed from the analysis, and the Source set as given. */
  function withWhatIf(source: ReturnType<typeof pick> | null) {
    let doc: Doc = addNode(STARTER, 'whatif', { x: 0, y: 900 }).doc
    doc = connect(doc, { source: 'analyse-1', target: 'whatif-1' })
    doc = setConfig(doc, 'whatif-1', { segment_weights: { s1: 2 }, extra_insights: [], narrative: false })
    return source ? setConfig(doc, 'source-1', source) : doc
  }

  it('limits a forecast and a what-if to the chosen sources', async () => {
    const { deps, calls } = fakes()
    await run(withWhatIf(pick(['r2'])), deps)
    expect(calls.forecastBodies[0]).toMatchObject({ resource_ids: ['r2'], horizon_weeks: 4 })
    expect(calls.whatifBodies[0]).toMatchObject({ resource_ids: ['r2'], segment_weights: { s1: 2 } })
  })

  it('sends no limit when the selection is every approved source', async () => {
    const { deps, calls } = fakes()
    await run(withWhatIf(null), deps)
    expect(calls.forecastBodies[0].resource_ids).toEqual([])
    expect(calls.whatifBodies[0].resource_ids).toEqual([])
  })

  it('asks nothing for an empty selection, because an empty limit would mean every source', async () => {
    const none = setConfig(withWhatIf(null), 'source-1', { mode: 'filter', resource_ids: [], segment_ids: [], source_types: ['survey'], languages: [] })
    const { deps, calls } = fakes()
    const r = await run(none, deps)
    expect(calls.forecast + calls.whatif).toBe(0)
    expect(r.status('forecast-1')).toBe('done')
    expect(r.states.get('forecast-1')!.message).toBe('Nothing to show')
    expect(r.states.get('whatif-1')!.message).toBe('Nothing to show')
  })

  it('refuses, with a reason, more sources than a query can follow', async () => {
    const many = Array.from({ length: 205 }, (_, i) => source(`x${i}`))
    const { deps, calls } = fakes({ sources: async () => [...many, source('extra', { status: 'staged' })] })
    const picked = withWhatIf(pick(many.slice(0, 201).map((m) => m.id)))
    const r = await run(picked, deps)
    expect(calls.forecast).toBe(0)
    expect(r.status('forecast-1')).toBe('error')
    expect(r.states.get('forecast-1')!.message).toMatch(/up to 200 chosen sources/)
  })

  it('says when rules about the pain points cannot apply to a forecast', async () => {
    let doc: Doc = addNode(STARTER, 'filter', { x: 0, y: 900 }).doc
    doc = setInput(doc, 'filter-1', 'analyse-1')
    doc = setConfig(doc, 'filter-1', { sentiments: ['negative'], segment_ids: [], source_types: [], languages: [], kinds: [], severities: [], theme_ids: [], since: null, until: null })
    doc = setInput(doc, 'forecast-1', 'filter-1')
    const r = await run(doc, fakes().deps)
    expect(r.states.get('forecast-1')!.log.join(' ')).toMatch(/do not apply here: only the sources are followed/)
  })

  it('shows only the roadmap cards for themes found in the chosen sources', async () => {
    // Roadmap fed straight from the analysis (not from a Themes node), over one chosen source
    let doc: Doc = setConfig(STARTER, 'source-1', pick(['r2']))
    doc = setInput(doc, 'roadmap-1', 'analyse-1')
    const seen: unknown[][] = []
    const { deps } = fakes({
      charts: async (specs) => {
        seen.push(specs)
        return specs.map((x) => (x.x === 'theme' && x.y === 'insights' ? { x: ['Exports', 'Other'], series: [{ name: 'n', values: [2, 0] }] } : chart('c'))) as never
      },
    })
    const r = await run(doc, deps)
    const items = (r.states.get('roadmap-1')!.result as { items: { title: string }[] }).items
    expect(items.map((i) => i.title)).toEqual(['Better exports']) // 'Later thing' belongs to a theme with no pain points in R2
    expect(seen.flat().some((x) => (x as { resources: string[] }).resources?.includes('r2'))).toBe(true)
  })

  it('leaves the roadmap whole, and asks nothing extra, when every source reaches it', async () => {
    const doc = setInput(STARTER, 'roadmap-1', 'analyse-1')
    const { deps, calls } = fakes()
    const r = await run(doc, deps)
    expect((r.states.get('roadmap-1')!.result as { items: unknown[] }).items).toHaveLength(2)
    expect(calls.charts).toHaveLength(1) // only the chart node's own request
  })
})
