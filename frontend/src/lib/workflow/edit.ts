import type { ChartSpec } from '../charts'
import { MAX_EDGES, MAX_NODES, whyNot, type Link } from './compile'
import { KINDS, type Doc, type NodeType, type WNode } from './registry'

const round = (n: number) => Math.round(n)

/** About how much room a node takes, for keeping new ones from landing on top of the others. */
const BOX = { w: 270, h: 170 }
const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < BOX.w && Math.abs(a.y - b.y) < BOX.h

/** The wanted position, or the nearest free one below it. */
export function freeSpot(doc: Doc, want: { x: number; y: number }, ignoreId?: string): { x: number; y: number } {
  for (let y = want.y, tries = 0; tries < 60; y += BOX.h, tries++) {
    if (!doc.nodes.some((n) => n.id !== ignoreId && overlaps(n.position, { x: want.x, y }))) return { x: want.x, y }
  }
  return want
}

/** A node id no other node has. */
function freshId(doc: Doc, prefix: string): string {
  const taken = new Set([...doc.nodes.map((n) => n.id), ...doc.edges.map((e) => e.id)])
  for (let i = 1; ; i++) if (!taken.has(`${prefix}${i}`)) return `${prefix}${i}`
}

/** A new node of this kind at a position, or the same document when the workflow is full. */
export function addNode(doc: Doc, type: NodeType, at: { x: number; y: number }): { doc: Doc; id: string | null } {
  if (doc.nodes.length >= MAX_NODES) return { doc, id: null }
  const id = freshId(doc, `${type}-`)
  const spot = freeSpot(doc, at)
  const node = { id, type, position: { x: round(spot.x), y: round(spot.y) }, config: KINDS[type].config() } as WNode
  return { doc: { ...doc, nodes: [...doc.nodes, node] }, id }
}

export function moveNode(doc: Doc, id: string, at: { x: number; y: number }): Doc {
  const x = round(at.x)
  const y = round(at.y)
  const node = doc.nodes.find((n) => n.id === id)
  if (!node || (node.position.x === x && node.position.y === y)) return doc
  return { ...doc, nodes: doc.nodes.map((n) => (n.id === id ? { ...n, position: { x, y } } : n)) }
}

/** Replace a node's settings. The type stays, so the settings are the type's own. */
export function setConfig<T extends WNode>(doc: Doc, id: string, config: T['config']): Doc {
  return { ...doc, nodes: doc.nodes.map((n) => (n.id === id ? ({ ...n, config } as WNode) : n)) }
}

/** Remove nodes and every connection that touched them. */
export function removeNodes(doc: Doc, ids: string[]): Doc {
  if (ids.length === 0) return doc
  const gone = new Set(ids)
  return { ...doc, nodes: doc.nodes.filter((n) => !gone.has(n.id)), edges: doc.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)) }
}

export function removeEdges(doc: Doc, ids: string[]): Doc {
  if (ids.length === 0) return doc
  const gone = new Set(ids)
  return { ...doc, edges: doc.edges.filter((e) => !gone.has(e.id)) }
}

/** Join two nodes. Returns the same document when the rules refuse it (the reason is `whyNot`). */
export function connect(doc: Doc, link: Link): Doc {
  if (whyNot(doc, link) !== null || doc.edges.length >= MAX_EDGES) return doc
  return { ...doc, edges: [...doc.edges, { id: freshId(doc, 'link-'), source: link.source, target: link.target }] }
}

/** Make `source` the input of `target`, replacing whatever fed it (what the "Input from" menu does). */
export function setInput(doc: Doc, target: string, source: string | null): Doc {
  const without = { ...doc, edges: doc.edges.filter((e) => e.target !== target) }
  if (!source) return without
  const joined = connect(without, { source, target })
  // Wired from the menu, the node may still sit where it was dropped: bring it to the right of its input if it overlaps.
  const from = joined.nodes.find((n) => n.id === source)
  const node = joined.nodes.find((n) => n.id === target)
  if (joined === without || !from || !node || node.position.x >= from.position.x + BOX.w - 20) return joined
  return moveNode(joined, target, freeSpot(joined, { x: from.position.x + 300, y: from.position.y }, target))
}

/** Where a new node goes: just right of the last one, or at the given point. */
export function nextSpot(doc: Doc): { x: number; y: number } {
  if (doc.nodes.length === 0) return { x: 0, y: 0 }
  const right = Math.max(...doc.nodes.map((n) => n.position.x))
  const last = doc.nodes.find((n) => n.position.x === right)!
  return { x: right + 280, y: last.position.y }
}

/**
 * A new chain for a chart from the Insights Studio: a Source of all sources, feeding a Chart that holds the spec as the
 * Studio shows it (its own filters, the page filters and any click filter already folded in). It goes below the nodes that
 * are there, so nothing already built is moved. The same document comes back, with `added: false`, when there is no room.
 */
export function addChartChain(doc: Doc, spec: ChartSpec, title: string | null): { doc: Doc; added: boolean } {
  if (doc.nodes.length + 2 > MAX_NODES || doc.edges.length + 1 > MAX_EDGES) return { doc, added: false }
  const below = doc.nodes.length ? Math.max(...doc.nodes.map((n) => n.position.y)) + BOX.h : 0
  const first = addNode(doc, 'source', { x: 0, y: below })
  const second = addNode(first.doc, 'chart', { x: 300, y: below })
  if (!first.id || !second.id) return { doc, added: false }
  const withSpec = setConfig<Extract<WNode, { type: 'chart' }>>(second.doc, second.id, { spec: { ...spec, title: title ?? spec.title ?? null } })
  return { doc: connect(withSpec, { source: first.id, target: second.id }), added: true }
}
