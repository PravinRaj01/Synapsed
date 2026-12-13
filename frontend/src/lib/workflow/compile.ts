import { acceptsOf, givesOf, KINDS, type Doc, type WEdge, type WNode } from './registry'

export const MAX_NODES = 40
export const MAX_EDGES = 80

export const nodeById = (doc: Doc, id: string) => doc.nodes.find((n) => n.id === id)
/** The node feeding this one, if any (a node takes one input). */
export const inputOf = (doc: Doc, id: string): WNode | undefined => {
  const edge = doc.edges.find((e) => e.target === id)
  return edge ? nodeById(doc, edge.source) : undefined
}
export const outputsOf = (doc: Doc, id: string): WNode[] =>
  doc.edges.filter((e) => e.source === id).flatMap((e) => nodeById(doc, e.target) ?? [])

/** Whether `from` can already be reached from `to` by following connections, so joining them would make a loop. */
function reaches(doc: Doc, from: string, to: string): boolean {
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const id = stack.pop()!
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const e of doc.edges) if (e.source === id) stack.push(e.target)
  }
  return false
}

export type Link = { source: string; target: string }

/** Why two nodes cannot be joined (worded for the person drawing the line), or null when they can. */
export function whyNot(doc: Doc, { source, target }: Link): string | null {
  const from = nodeById(doc, source)
  const to = nodeById(doc, target)
  if (!from || !to) return 'That node is not on the canvas.'
  if (source === target) return 'A node cannot feed itself.'
  const gives = givesOf(from)
  if (!gives) return `${KINDS[from.type].label} shows a result and has nothing to pass on.`
  if (acceptsOf(to).length === 0) return `${KINDS[to.type].label} starts a flow, so it takes no input.`
  if (!acceptsOf(to).includes(gives)) {
    const feeders = Object.values(KINDS).filter((k) => k.gives && acceptsOf(to).includes(k.gives)).map((k) => k.label)
    const list = feeders.length > 1 ? `${feeders.slice(0, -1).join(', ')} or ${feeders.at(-1)}` : feeders[0]
    return `${KINDS[to.type].label} can't take ${gives === 'themes' ? 'a theme ranking' : 'sources'} from ${KINDS[from.type].label}. Connect it to a ${list} node instead.`
  }
  if (doc.edges.some((e) => e.target === target)) return `${KINDS[to.type].label} already has an input. Remove it first.`
  if (doc.edges.some((e) => e.source === source && e.target === target)) return 'Those are already connected.'
  if (reaches(doc, target, source)) return 'That would make a loop.'
  if (doc.edges.length >= MAX_EDGES) return `A workflow can have at most ${MAX_EDGES} connections.`
  return null
}

export const canConnect = (doc: Doc, link: Link) => whyNot(doc, link) === null

/** `blocksSave`: the server would refuse to store the workflow like this, so saving waits until it is put right. */
export type Issue = { nodeId: string | null; level: 'error' | 'warning'; message: string; blocksSave?: boolean }

/** The first Source upstream of a node, or undefined when the chain does not start at one. */
function rootOf(doc: Doc, id: string): WNode | undefined {
  const seen = new Set<string>()
  for (let node = nodeById(doc, id); node && !seen.has(node.id); node = inputOf(doc, node.id)) {
    if (node.type === 'source') return node
    seen.add(node.id)
  }
  return undefined
}

const MIN_GAP = 0.02

/** What stops this workflow from running, or deserves a second look. Each node's own settings are checked too. */
export function validate(doc: Doc): Issue[] {
  const issues: Issue[] = []
  const add = (nodeId: string | null, level: Issue['level'], message: string, blocksSave = false) => issues.push({ nodeId, level, message, ...(blocksSave && { blocksSave }) })
  if (doc.nodes.length === 0) add(null, 'warning', 'Add a Source to start a workflow.')
  for (const node of doc.nodes) {
    const kind = KINDS[node.type]
    if (kind.accepts.length > 0 && !inputOf(doc, node.id)) add(node.id, 'error', `${kind.label} needs an input: connect something to it.`)
    else if (kind.accepts.length > 0 && !rootOf(doc, node.id)) add(node.id, 'error', 'Nothing here starts at a Source.')
    if (kind.gives && !doc.edges.some((e) => e.source === node.id)) add(node.id, 'warning', `Nothing uses what ${kind.label} produces.`)

    if (node.type === 'source' && node.config?.mode === 'pick' && !node.config.resource_ids?.length) add(node.id, 'error', 'Pick at least one source, or choose another mode.')
    if (node.type === 'source' && node.config?.mode === 'filter' && !node.config.segment_ids?.length && !node.config.source_types?.length && !node.config.languages?.length) add(node.id, 'error', 'Choose a segment, type or language to filter by.')
    if (node.type === 'analyse') {
      const { join_similarity: join, new_similarity: fresh } = node.config ?? {}
      if (join != null && fresh != null && Math.round(fresh * 1e4) > Math.round((join - MIN_GAP) * 1e4)) add(node.id, 'error', `The new-theme similarity must be at least ${MIN_GAP} below the join similarity.`)
    }
    if (node.type === 'whatif' && node.config && !Object.keys(node.config.segment_weights ?? {}).length && !node.config.extra_insights?.length) add(node.id, 'error', 'Change a segment weight or add pain points to test.')
    if (node.type === 'whatif' && node.config?.extra_insights?.some((e) => !e.theme_id)) add(node.id, 'error', 'Choose a theme for each pain-point row, or remove the row.', true)
    if (node.type === 'chart' && node.config.spec.type === 'stacked_bar' && !node.config.spec.split_by) add(node.id, 'error', 'A stacked bar needs a split.', true)
    if (node.type === 'chart' && node.config.spec.split_by && node.config.spec.split_by === node.config.spec.x) add(node.id, 'error', 'The split must differ from the axis.', true)
    if (node.type === 'roadmap' && !node.config?.horizons?.length) add(node.id, 'error', 'Choose at least one horizon.', true)
  }
  if (doc.nodes.length > 0 && !doc.nodes.some((n) => n.type === 'analyse') && !issues.some((i) => i.level === 'error')) {
    add(null, 'warning', 'There is no Analyse node, so results reflect what was analysed earlier.')
  }
  return issues
}

/** Nodes in the order they would run: every node after the one that feeds it, otherwise top to bottom. */
export function runOrder(doc: Doc): WNode[] {
  const placed = new Set<string>()
  const left = [...doc.nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
  const out: WNode[] = []
  while (left.length) {
    const i = left.findIndex((n) => {
      const feeder = inputOf(doc, n.id)
      return !feeder || placed.has(feeder.id)
    })
    const [next] = left.splice(i === -1 ? 0 : i, 1) // a loop cannot be saved, but never spin on one
    placed.add(next.id)
    out.push(next)
  }
  return out
}

export const issuesFor = (issues: Issue[], id: string) => issues.filter((i) => i.nodeId === id)
export type { WEdge }
