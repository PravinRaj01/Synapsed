import type { Breakdown } from '@/lib/breakdown'

/** A theme's "why it ranks here" numbers as the server returns them: Enterprise (weight 3) adds most of the score. */
export const breakdownFixture = (patch: Partial<Breakdown> = {}): Breakdown => ({
  theme_id: 't1',
  label: 'Report exports time out',
  business_impact: 62.5,
  raw: 25,
  strongest_raw: 40,
  segments: [
    { segment_id: 'seg-e', name: 'Enterprise', weight: 3, insights: 2, points: 18, share: 0.72 },
    { segment_id: null, name: 'No segment', weight: 1, insights: 2, points: 7, share: 0.28 },
  ],
  severity: { '1': 0, '2': 1, '3': 1, '4': 2, '5': 0 },
  kinds: { pain_point: 3, feature_request: 1 },
  sentiment: { positive: 0, neutral: 1, negative: 3 },
  sources: [{ resource_id: 'r1', title: 'Interview: finance lead', insights: 3 }, { resource_id: 'r2', title: 'Support ticket 5130', insights: 1 }],
  source_count: 2,
  confidence: { sources: 2, mentions: 4, cohesion: 0.86, sources_points: 1.6, mentions_points: 1.2, agreement_points: 1.6, score: 4 },
  ...patch,
})
