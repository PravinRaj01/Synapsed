import type { ChartResult, ChartSpec, OpportunityMatrix } from '@/lib/charts'
import type { RoadmapItem } from '@/lib/board'
import type { ExecutiveReport } from '@/lib/executive'
import type { Overview } from '@/lib/onboarding'
import type { ThemeRow } from '@/lib/vault'
import raw from './sample.json'

type Chart = { spec: ChartSpec; result: ChartResult }

/**
 * What the landing page shows: the answers the real API gave for the built-in demo sandbox ("Ledgerly", an invented
 * finance app), frozen. Rebuilt by `backend/scripts/build_landing_sample.py`. The public page never calls the API.
 */
export const SAMPLE = raw as unknown as {
  campaign: string
  overview: Overview
  themes: ThemeRow[]
  roadmap: RoadmapItem[]
  report: ExecutiveReport
  matrix: OpportunityMatrix
  charts: {
    byTheme: Chart
    /** The sentiment-by-segment chart: key '' is everyone, every other key is a theme name from `byTheme`. */
    bySegment: Record<string, Chart>
  }
}
