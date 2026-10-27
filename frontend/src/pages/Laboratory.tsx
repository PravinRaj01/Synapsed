import { FlaskConical } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Link, useParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ChartCardSkeleton, Loading, Skeleton } from '@/components/ui/Skeleton'
import { useCampaigns } from '@/lib/campaigns'
import { useWide } from '@/lib/useWide'
import { useCampaign } from '@/stores/campaign'

const PipelineTab = lazy(() => import('@/components/lab/PipelineTab'))
const ScenarioTab = lazy(() => import('@/components/lab/ScenarioTab'))
const WorkflowBuilder = lazy(() => import('@/components/lab/builder/WorkflowBuilder'))

type View = 'builder' | 'pipeline' | 'scenario'
const HEADING: Record<View, { title: string; subtitle: string }> = {
  builder: { title: 'Workflow builder', subtitle: 'Wire sources, filters, analysis and results into a workflow of your own.' },
  pipeline: { title: 'Pipeline', subtitle: 'Watch the analysis pipeline run, and replay a past run step by step.' },
  scenario: { title: 'Scenario', subtitle: 'Forecast a theme, and test what-if scenarios on the evidence.' },
}

/** Watch the analysis pipeline run, and test what-if scenarios on the evidence. */
export default function Laboratory() {
  const view = useParams().view
  const tab: View = view === 'scenario' ? 'scenario' : view === 'pipeline' ? 'pipeline' : 'builder' // in the address, so it survives a reload and can be shared
  const wide = useWide()
  const bleed = tab === 'builder' && wide // the builder fills the window on a wide screen: no title above it, the canvas has its own
  const campaigns = useCampaigns()
  const { campaignId } = useCampaign()
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.[0]

  const header = bleed ? null : <PageHeader eyebrow="Discovery Laboratory" title={HEADING[tab].title} subtitle={HEADING[tab].subtitle} />

  if (campaigns.isLoading) {
    return <>{header}<Loading label="Loading the laboratory"><Skeleton className={bleed ? 'h-[calc(100dvh-var(--header-h))] w-full rounded-none' : 'h-[26rem] w-full rounded-card'} /></Loading></>
  }
  if (campaigns.isError) {
    return (
      <div className={bleed ? 'p-6' : undefined}>
        {header}
        <Card className="py-14 text-center">
          <p role="alert" className="text-sm text-negative">{campaigns.error.message}</p>
          <Button className="mt-4" onClick={() => campaigns.refetch()}>Try again</Button>
        </Card>
      </div>
    )
  }
  if (!campaign) {
    return (
      <div className={bleed ? 'p-6' : undefined}>
        {header}
        <Card className="grid place-items-center gap-3 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-accent-tint text-accent"><FlaskConical className="size-6" aria-hidden /></span>
          <h2 className="text-lg font-semibold text-ink">Nothing to explore yet</h2>
          <p className="max-w-md text-sm text-muted">The laboratory works on a campaign. Create one, add sources and run the analysis.</p>
          <Link to="/onboarding" className="text-sm font-medium text-accent hover:underline">Set up a campaign</Link>
        </Card>
      </div>
    )
  }
  return (
    <>
      {header}
      <Suspense fallback={<Loading label="Loading">{bleed ? <Skeleton className="h-[calc(100dvh-var(--header-h))] w-full rounded-none" /> : <ChartCardSkeleton className="h-96" />}</Loading>}>
        {tab === 'builder' ? <WorkflowBuilder campaignId={campaign.id} /> : tab === 'pipeline' ? <PipelineTab campaignId={campaign.id} /> : <ScenarioTab campaignId={campaign.id} />}
      </Suspense>
    </>
  )
}
