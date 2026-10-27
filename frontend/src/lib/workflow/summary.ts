import { describeSpec } from '../charts'
import { METRIC_LABEL } from '../scenario'
import { withDefaults, type WNode } from './registry'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** One short line saying what a node is set to, shown on the node itself so the canvas can be read at a glance. */
export function summarize(node: WNode): string {
  switch (node.type) {
    case 'source': {
      const c = node.config
      if (c?.mode === 'pick') return c.resource_ids?.length ? `${plural(c.resource_ids.length, 'source')} picked` : 'No sources picked'
      if (c?.mode === 'filter') {
        const rules = [c.segment_ids?.length, c.source_types?.length, c.languages?.length].filter(Boolean).length
        return rules ? `Sources matching ${plural(rules, 'rule')}` : 'No rule chosen'
      }
      return 'All approved sources'
    }
    case 'filter': {
      const c = node.config ?? {}
      const rules = [c.segment_ids, c.source_types, c.languages, c.sentiments, c.kinds, c.severities, c.theme_ids].filter((l) => l?.length).length + (c.since || c.until ? 1 : 0)
      return rules ? `${plural(rules, 'rule')} set` : 'Keeps everything'
    }
    case 'analyse': {
      const c = withDefaults(node)
      const own = [c.join_similarity, c.new_similarity, c.agent_max_steps, c.batch_size].filter((v) => v != null).length
      return `${own ? plural(own, 'custom setting') : 'Default settings'}${c.roadmap === false ? ', roadmap untouched' : ''}`
    }
    case 'themes':
      return `Top ${withDefaults(node).limit} by ${withDefaults(node).measure === 'insights' ? 'pain points' : 'business impact'}`
    case 'chart': {
      const s = node.config.spec
      return s.title || describeSpec(s, s.y)
    }
    case 'roadmap':
      return `${(node.config?.horizons ?? []).join(', ') || 'No horizon'}, up to ${node.config?.limit ?? 10}`
    case 'forecast':
      return `${METRIC_LABEL[withDefaults(node).metric]}, ${withDefaults(node).horizon_weeks} weeks ahead`
    case 'whatif': {
      const c = node.config ?? { segment_weights: {}, extra_insights: [] }
      const changes = Object.keys(c.segment_weights ?? {}).length + (c.extra_insights?.length ?? 0)
      return changes ? plural(changes, 'change') + ' to test' : 'Nothing to test yet'
    }
  }
}

