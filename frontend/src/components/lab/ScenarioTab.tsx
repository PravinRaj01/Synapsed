import { FadeIn } from '@/components/ui/Skeleton'
import { ForecastCard } from './ForecastCard'
import { ScenarioCard } from './ScenarioCard'

/** The Scenario tab: where the evidence is heading, and what would change if the assumptions did. */
export default function ScenarioTab({ campaignId }: { campaignId: string }) {
  return (
    <FadeIn className="space-y-4">
      <p className="max-w-2xl text-sm text-muted">Both tools work from the evidence already in this campaign and are estimates: a trend of past weeks, and a recalculation under your assumptions. They are not predictions.</p>
      <ForecastCard campaignId={campaignId} />
      <ScenarioCard campaignId={campaignId} />
    </FadeIn>
  )
}
