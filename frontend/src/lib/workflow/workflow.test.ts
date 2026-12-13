import { describe, expect, it } from 'vitest'
import { stableKey } from '../canvases'
import { canConnect, inputOf, MAX_NODES, runOrder, validate, whyNot } from './compile'
import type { ChartSpec } from '../charts'
import { addChartChain, addNode, connect, freeSpot, moveNode, removeEdges, removeNodes, setConfig, setInput } from './edit'
import { groupingNumbers, groupingOf, KINDS, NODE_TYPES, toDoc, type Doc } from './registry'
import { STARTER } from './starter'
import { summarize } from './summary'

const at = { x: 0, y: 0 }
/** A document of the given kinds, joined in a line, each node named after its kind. */
function line(...types: (keyof typeof KINDS)[]): Doc {
  let doc: Doc = { v: 1, nodes: [], edges: [] }
  for (const t of types) doc = addNode(doc, t, { x: doc.nodes.length * 300, y: 0 }).doc
  for (let i = 1; i < doc.nodes.length; i++) doc = connect(doc, { source: doc.nodes[i - 1].id, target: doc.nodes[i].id })
  return doc
}

describe('which nodes can be joined', () => {
  const doc = line('source', 'filter', 'analyse', 'themes')

  it('lets sources flow forward and refuses everything else with a reason', () => {
    expect(doc.edges).toHaveLength(3)
    expect(whyNot(doc, { source: 'source-1', target: 'source-1' })).toMatch(/feed itself/)
    expect(whyNot(doc, { source: 'themes-1', target: 'filter-1' })).toBeTruthy() // themes cannot go back to a filter
    expect(whyNot(doc, { source: 'filter-1', target: 'source-1' })).toMatch(/takes no input/)
    expect(whyNot(doc, { source: 'nope', target: 'source-1' })).toMatch(/not on the canvas/)
  })

  it('gives every node a single input', () => {
    const more = addNode(doc, 'source', at)
    expect(whyNot(more.doc, { source: more.id!, target: 'filter-1' })).toMatch(/already has an input/)
    expect(connect(more.doc, { source: more.id!, target: 'filter-1' })).toBe(more.doc)
  })

  it('refuses a loop, however long', () => {
    // filter -> analyse is joined; analyse -> filter would close it (and filter already has an input from the source,
    // so free it first to isolate the loop rule).
    const free = removeEdges(doc, [doc.edges[0].id])
    expect(whyNot(free, { source: 'analyse-1', target: 'filter-1' })).toMatch(/loop/)
  })

  it('does not let a result node feed anything, and respects what each node accepts', () => {
    const d = line('source', 'chart')
    const extra = addNode(d, 'filter', at)
    expect(whyNot(extra.doc, { source: 'chart-1', target: extra.id! })).toMatch(/shows a result/)
    const themes = line('source', 'themes')
    const forecast = addNode(themes, 'forecast', at)
    expect(canConnect(forecast.doc, { source: 'themes-1', target: forecast.id! })).toBe(false) // a forecast needs sources, not themes
    const chart = addNode(themes, 'chart', at)
    expect(whyNot(chart.doc, { source: 'themes-1', target: chart.id! })).toBe("Chart can't take a theme ranking from Themes. Connect it to a Source, Filter or Analyse node instead.")
    const roadmap = addNode(themes, 'roadmap', at)
    expect(canConnect(roadmap.doc, { source: 'themes-1', target: roadmap.id! })).toBe(true) // a roadmap takes either
  })
})

describe('editing', () => {
  it('numbers new nodes so no two share an id', () => {
    const a = addNode({ v: 1, nodes: [], edges: [] }, 'filter', at)
    const b = addNode(a.doc, 'filter', at)
    expect([a.id, b.id]).toEqual(['filter-1', 'filter-2'])
  })

  it('does not add past the limit', () => {
    let doc: Doc = { v: 1, nodes: [], edges: [] }
    for (let i = 0; i < 45; i++) doc = addNode(doc, 'filter', at).doc
    expect(doc.nodes).toHaveLength(40)
  })

  it('removing a node takes its connections with it', () => {
    const doc = removeNodes(line('source', 'filter', 'themes'), ['filter-1'])
    expect(doc.nodes.map((n) => n.id)).toEqual(['source-1', 'themes-1'])
    expect(doc.edges).toEqual([])
  })

  it('"Input from" replaces whatever fed the node, and None disconnects it', () => {
    const base = line('source', 'filter')
    const second = addNode(base, 'source', at)
    const swapped = setInput(second.doc, 'filter-1', second.id!)
    expect(inputOf(swapped, 'filter-1')?.id).toBe(second.id)
    expect(swapped.edges).toHaveLength(1)
    expect(inputOf(setInput(swapped, 'filter-1', null), 'filter-1')).toBeUndefined()
  })

  it('puts a new node in a free spot instead of on top of another', () => {
    const a = addNode({ v: 1, nodes: [], edges: [] }, 'filter', { x: 100, y: 100 })
    const b = addNode(a.doc, 'filter', { x: 100, y: 100 })
    const c = addNode(b.doc, 'filter', { x: 130, y: 120 })
    const spots = c.doc.nodes.map((n) => n.position)
    expect(spots[0]).toEqual({ x: 100, y: 100 })
    expect(new Set(spots.map((p) => `${p.x},${p.y}`)).size).toBe(3)
    expect(freeSpot(c.doc, { x: 100, y: 100 })).not.toEqual({ x: 100, y: 100 })
  })

  it('brings a node to the right of its input when it is wired from the menu', () => {
    let doc = addNode({ v: 1, nodes: [], edges: [] }, 'source', { x: 500, y: 300 }).doc
    doc = addNode(doc, 'filter', { x: 0, y: 0 }).doc // dropped far to the left
    doc = setInput(doc, 'filter-1', 'source-1')
    const [source, filter] = doc.nodes.map((n) => n.position)
    expect(filter.x).toBeGreaterThan(source.x + 200)
    expect(filter.y).toBe(source.y)
    // one that is already to the right stays put
    const far = addNode(doc, 'themes', { x: 1200, y: 40 })
    expect(setInput(far.doc, 'themes-1', 'filter-1').nodes[2].position).toEqual({ x: 1200, y: 40 })
  })

  it('keeps the same document when nothing changed, so it is not saved again', () => {
    const doc = line('source')
    expect(moveNode(doc, 'source-1', { x: 0, y: 0 })).toBe(doc)
    expect(moveNode(doc, 'source-1', { x: 16.4, y: 32 }).nodes[0].position).toEqual({ x: 16, y: 32 })
    expect(removeNodes(doc, [])).toBe(doc)
  })

  it('replaces only the settings of the node named', () => {
    const doc = setConfig(line('source', 'themes'), 'themes-1', { limit: 3, measure: 'insights' })
    expect(doc.nodes[1].config).toEqual({ limit: 3, measure: 'insights' })
    expect(summarize(doc.nodes[1])).toBe('Top 3 by mentions')
  })
})

describe('checking a workflow', () => {
  const messages = (doc: Doc) => validate(doc).map((i) => i.message)

  it('has nothing to say about the starter', () => {
    expect(validate(STARTER)).toEqual([])
  })

  it('asks for a first node when the canvas is empty', () => {
    expect(messages({ v: 1, nodes: [], edges: [] })[0]).toMatch(/Add a Source/)
  })

  it('flags a node with no input, and one that does not start at a source', () => {
    const doc = addNode(line('source'), 'themes', at).doc
    expect(messages(doc).some((m) => /needs an input/.test(m))).toBe(true)
    const chain = connect(addNode(addNode({ v: 1, nodes: [], edges: [] }, 'filter', at).doc, 'themes', at).doc, { source: 'filter-1', target: 'themes-1' })
    expect(messages(chain).some((m) => /Nothing here starts at a Source/.test(m) || /needs an input/.test(m))).toBe(true)
  })

  it('checks each kind of node on its own settings', () => {
    let doc = line('source')
    doc = setConfig(doc, 'source-1', { mode: 'pick', resource_ids: [], segment_ids: [], source_types: [], languages: [] })
    expect(messages(doc).some((m) => /Pick at least one source/.test(m))).toBe(true)

    const analyse = setConfig(line('source', 'analyse'), 'analyse-1', { join_similarity: 0.85, new_similarity: 0.84, roadmap: true })
    expect(messages(analyse).some((m) => /at least 0.02 below/.test(m))).toBe(true)
    const fine = setConfig(line('source', 'analyse'), 'analyse-1', { join_similarity: 0.85, new_similarity: 0.83, roadmap: true })
    expect(messages(fine).some((m) => /at least 0.02 below/.test(m))).toBe(false) // exactly the smallest gap is allowed

    const idle = line('source', 'whatif')
    expect(messages(idle).some((m) => /Change a segment weight/.test(m))).toBe(true)
  })

  it('marks the problems the server would refuse, so saving can wait', () => {
    const stacked = setConfig(line('source', 'chart'), 'chart-1', { spec: { type: 'stacked_bar', x: 'theme', y: 'insights', split_by: null, filters: [], limit: 8 } })
    expect(validate(stacked).filter((i) => i.blocksSave).map((i) => i.message)).toEqual(['A stacked bar needs a split.'])
    const noHorizon = setConfig(line('source', 'roadmap'), 'roadmap-1', { horizons: [], limit: 10 })
    expect(validate(noHorizon).some((i) => i.blocksSave)).toBe(true)
    const blank = setConfig(line('source', 'whatif'), 'whatif-1', { segment_weights: {}, extra_insights: [{ theme_id: '', segment_id: null, count: 5, severity: null }], narrative: false })
    expect(validate(blank).some((i) => i.blocksSave)).toBe(true)
    expect(validate(STARTER).some((i) => i.blocksSave)).toBe(false)
  })

  it('warns when nothing analyses, and when a node produces something nobody uses', () => {
    expect(messages(line('source', 'themes')).some((m) => /no Analyse node/.test(m))).toBe(true)
    expect(messages(line('source', 'filter')).some((m) => /Nothing uses what Filter produces/.test(m))).toBe(true)
  })

  it('lists nodes in the order they would run', () => {
    const doc = line('source', 'filter', 'analyse', 'themes')
    expect(runOrder(doc).map((n) => n.type)).toEqual(['source', 'filter', 'analyse', 'themes'])
    // moved around the canvas, the order still follows the connections
    const shuffled = moveNode(moveNode(doc, 'source-1', { x: 900, y: 500 }), 'themes-1', { x: -500, y: -500 })
    expect(runOrder(shuffled).map((n) => n.type)).toEqual(['source', 'filter', 'analyse', 'themes'])
  })
})

describe('the saved document', () => {
  it('fills in the lists a saved workflow may leave out', () => {
    expect(toDoc(undefined)).toEqual({ v: 1, nodes: [], edges: [] })
    expect(toDoc({ v: 1 })).toEqual({ v: 1, nodes: [], edges: [] })
  })

  it('treats a document the server filled in as the same as the one sent', () => {
    // The server adds a null size and empty lists; none of that is a change worth saving again.
    const returned = { ...STARTER, nodes: STARTER.nodes.map((n) => (n.type === 'source' ? { ...n, size: null, config: { ...n.config, languages: [] } } : { ...n, size: null })) } as Doc
    expect(stableKey(returned)).toBe(stableKey(STARTER))
    expect(stableKey(setConfig(STARTER, 'themes-1', { limit: 3, measure: 'impact' }))).not.toBe(stableKey(STARTER))
  })

  it('has a way to build every kind of node, each with what it needs', () => {
    for (const type of NODE_TYPES) {
      const { doc } = addNode({ v: 1, nodes: [], edges: [] }, type, at)
      expect(doc.nodes[0].config, type).toBeTruthy()
      expect(summarize(doc.nodes[0]), type).toBeTruthy()
    }
  })
})

describe('theme grouping', () => {
  it('reads the saved numbers as a choice, and anything else as custom', () => {
    expect(groupingOf({})).toBe('balanced')
    expect(groupingOf({ join_similarity: null, new_similarity: null })).toBe('balanced')
    expect(groupingOf({ join_similarity: 0.86, new_similarity: 0.75 })).toBe('broader')
    expect(groupingOf({ join_similarity: 0.94, new_similarity: 0.86 })).toBe('stricter')
    expect(groupingOf({ join_similarity: 0.9, new_similarity: 0.8 })).toBe('custom')
    expect(groupingOf({ agent_max_steps: 0 })).toBe('custom') // tuning set by hand earlier
    expect(groupingOf({ batch_size: 5 })).toBe('custom')
  })

  it('round-trips each choice, clearing any other tuning, and every choice passes the same checks as the server', () => {
    for (const g of ['broader', 'balanced', 'stricter'] as const) {
      expect(groupingOf(groupingNumbers(g))).toBe(g)
      const doc = setConfig(line('source', 'analyse'), 'analyse-1', { ...groupingNumbers(g), roadmap: true })
      expect(validate(doc).some((i) => /below the join/.test(i.message))).toBe(false)
    }
    expect(groupingNumbers('stricter')).toMatchObject({ agent_max_steps: null, batch_size: null })
  })

  it('names the choice on the node', () => {
    const doc = setConfig(line('source', 'analyse'), 'analyse-1', { ...groupingNumbers('stricter'), roadmap: false })
    expect(summarize(doc.nodes[1])).toBe('Stricter theme grouping, roadmap untouched')
    expect(summarize(line('source', 'analyse').nodes[1])).toBe('Balanced theme grouping')
  })
})

describe('sending a Studio chart to the workflow', () => {
  const spec: ChartSpec = { type: 'bar', x: 'segment', y: 'insights', split_by: null, filters: [{ field: 'sentiment', values: ['negative'] }], limit: 8, title: 'By segment', since: null, until: null, resources: [] }

  it('adds a Source of all sources feeding a Chart that holds the spec as shown, below what is there', () => {
    const { doc, added } = addChartChain(STARTER, spec, 'My chart')
    expect(added).toBe(true)
    const source = doc.nodes.at(-2)!
    const chart = doc.nodes.at(-1)!
    expect([source.type, chart.type]).toEqual(['source', 'chart'])
    expect(source.config).toMatchObject({ mode: 'all' })
    expect(chart.config).toEqual({ spec: { ...spec, title: 'My chart' } })
    expect(doc.edges.at(-1)).toMatchObject({ source: source.id, target: chart.id })
    expect(source.position.y).toBeGreaterThan(Math.max(...STARTER.nodes.map((n) => n.position.y)))
    expect(doc.nodes.slice(0, STARTER.nodes.length)).toEqual(STARTER.nodes) // nothing already built moved
    expect(validate(doc).filter((i) => i.blocksSave)).toEqual([]) // the server would accept it
  })

  it("keeps the spec's own title when the tile has none, and has none when neither does", () => {
    expect(addChartChain(STARTER, spec, null).doc.nodes.at(-1)!.config).toMatchObject({ spec: { title: 'By segment' } })
    expect(addChartChain(STARTER, { ...spec, title: null }, null).doc.nodes.at(-1)!.config).toMatchObject({ spec: { title: null } })
  })

  it('starts at the corner of an empty workflow', () => {
    const { doc } = addChartChain({ v: 1, nodes: [], edges: [] }, spec, null)
    expect(doc.nodes.map((n) => n.position)).toEqual([{ x: 0, y: 0 }, { x: 300, y: 0 }])
  })

  it('makes a separate chain each time', () => {
    const twice = addChartChain(addChartChain(STARTER, spec, 'one').doc, spec, 'two').doc
    expect(twice.nodes).toHaveLength(STARTER.nodes.length + 4)
    expect(new Set(twice.nodes.map((n) => n.id)).size).toBe(twice.nodes.length)
    expect(twice.edges).toHaveLength(STARTER.edges.length + 2)
  })

  it('leaves a full workflow alone', () => {
    const full: Doc = { v: 1, nodes: Array.from({ length: MAX_NODES - 1 }, (_, i) => ({ id: 'source-' + (i + 1), type: 'source' as const, position: { x: i * 10, y: 0 }, config: { mode: 'all' as const } })), edges: [] }
    const result = addChartChain(full, spec, null)
    expect(result.added).toBe(false)
    expect(result.doc).toBe(full)
  })
})
