import { BarChart3, Filter, FlaskConical, Layers, LineChart, Map as MapIcon, Sparkles, Waypoints, type LucideIcon } from 'lucide-react'
import type { WorkflowDoc } from '../canvases'

export type WNode = NonNullable<WorkflowDoc['nodes']>[number]
export type WEdge = NonNullable<WorkflowDoc['edges']>[number]
export type NodeType = WNode['type']
/** What flows along a connection: a set of sources, or the themes found in them. */
export type Port = 'slice' | 'themes'
/** A workflow document with its defaults filled in, so the code never has to ask whether a list is there. */
export type Doc = { v: 1; nodes: WNode[]; edges: WEdge[] }

export function toDoc(raw: WorkflowDoc | null | undefined): Doc {
  return { v: 1, nodes: raw?.nodes ?? [], edges: raw?.edges ?? [] }
}

export type Kind = {
  label: string
  blurb: string
  icon: LucideIcon
  /** The kinds of data this node can be fed (none for a Source, which starts a flow). */
  accepts: Port[]
  /** What it passes on (none for the nodes that end a flow by showing a result). */
  gives: Port | null
  /** A fresh node's settings. */
  config: () => WNode['config']
}

export const KINDS: Record<NodeType, Kind> = {
  source: {
    label: 'Source', blurb: 'Where the flow starts: all your sources, some you pick, or those matching a rule.', icon: Layers,
    accepts: [], gives: 'slice', config: () => ({ mode: 'all', resource_ids: [], segment_ids: [], source_types: [], languages: [] }),
  },
  filter: {
    label: 'Filter', blurb: 'Keep only the sources and pain points that match.', icon: Filter,
    accepts: ['slice'], gives: 'slice', config: () => ({ segment_ids: [], source_types: [], languages: [], sentiments: [], kinds: [], severities: [], theme_ids: [], since: null, until: null }),
  },
  analyse: {
    label: 'Analyse', blurb: 'Run the analysis on the sources that reach it, with its own settings.', icon: FlaskConical,
    accepts: ['slice'], gives: 'slice', config: () => ({ join_similarity: null, new_similarity: null, agent_max_steps: null, batch_size: null, roadmap: true }),
  },
  themes: {
    label: 'Themes', blurb: 'The recurring problems (themes) found in these sources, ranked by business impact.', icon: Waypoints,
    accepts: ['slice'], gives: 'themes', config: () => ({ limit: 8, measure: 'impact' }),
  },
  chart: {
    label: 'Chart', blurb: 'A chart of these sources.', icon: BarChart3,
    accepts: ['slice'], gives: null, config: () => ({ spec: { type: 'bar', x: 'theme', y: 'impact', filters: [], limit: 8, title: 'Impact by theme' } }),
  },
  roadmap: {
    label: 'Roadmap', blurb: 'The roadmap items these sources lead to.', icon: MapIcon,
    accepts: ['slice', 'themes'], gives: null, config: () => ({ horizons: ['now', 'next', 'later'], limit: 10 }),
  },
  forecast: {
    label: 'Forecast', blurb: 'Where the weekly pain points are heading.', icon: LineChart,
    accepts: ['slice'], gives: null, config: () => ({ metric: 'insights', theme_id: null, segment_id: null, horizon_weeks: 4, narrative: false }),
  },
  whatif: {
    label: 'What-if', blurb: 'Test how the ranking changes if a priority shifts.', icon: Sparkles,
    accepts: ['slice', 'themes'], gives: null, config: () => ({ segment_weights: {}, extra_insights: [], narrative: false }),
  },
}

export const NODE_TYPES = Object.keys(KINDS) as NodeType[]
export const PALETTE_ORDER: NodeType[] = ['source', 'filter', 'analyse', 'themes', 'chart', 'roadmap', 'forecast', 'whatif']

/** Which port a node hands on, as the connection check needs it. */
export const givesOf = (node: WNode): Port | null => KINDS[node.type].gives
export const acceptsOf = (node: WNode): Port[] => KINDS[node.type].accepts

/** The settings type of one kind of node, as saved (a field left at its default may be missing). */
export type Config<T extends NodeType> = Extract<WNode, { type: T }>['config']

/** The same with every field present, which is what the settings forms work with: `withDefaults` fills the gaps. */
export type Full<T extends NodeType> = Required<NonNullable<Config<T>>>
export const withDefaults = <T extends NodeType>(node: Extract<WNode, { type: T }>): Full<T> => ({ ...KINDS[node.type].config(), ...node.config }) as Full<T>
