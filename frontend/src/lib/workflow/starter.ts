import type { Doc } from './registry'

/**
 * The workflow a campaign starts with: all sources, analysed, then the themes and the roadmap they lead to, with a
 * chart and a forecast alongside. A manager's first change saves it as "Main".
 */
export const STARTER: Doc = {
  v: 1,
  nodes: [
    { id: 'source-1', type: 'source', position: { x: 0, y: 160 }, config: { mode: 'all', resource_ids: [], segment_ids: [], source_types: [], languages: [] } },
    { id: 'analyse-1', type: 'analyse', position: { x: 300, y: 160 }, config: { join_similarity: null, new_similarity: null, agent_max_steps: null, batch_size: null, roadmap: true } },
    { id: 'themes-1', type: 'themes', position: { x: 600, y: 40 }, config: { limit: 8, measure: 'impact' } },
    { id: 'roadmap-1', type: 'roadmap', position: { x: 900, y: 40 }, config: { horizons: ['now', 'next', 'later'], limit: 10 } },
    { id: 'chart-1', type: 'chart', position: { x: 600, y: 240 }, config: { spec: { type: 'stacked_bar', x: 'segment', y: 'insights', split_by: 'sentiment', filters: [], limit: 8, title: 'Sentiment by customer segment' } } },
    { id: 'forecast-1', type: 'forecast', position: { x: 600, y: 440 }, config: { metric: 'insights', theme_id: null, segment_id: null, horizon_weeks: 4, narrative: false } },
  ],
  edges: [
    { id: 'link-1', source: 'source-1', target: 'analyse-1' },
    { id: 'link-2', source: 'analyse-1', target: 'themes-1' },
    { id: 'link-3', source: 'themes-1', target: 'roadmap-1' },
    { id: 'link-4', source: 'analyse-1', target: 'chart-1' },
    { id: 'link-5', source: 'analyse-1', target: 'forecast-1' },
  ],
}
