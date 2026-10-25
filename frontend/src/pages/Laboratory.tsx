import { FlaskConical } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Link, useSearchParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { ChartCardSkeleton, Loading, Skeleton } from '@/components/ui/Skeleton'
import { useCampaigns } from '@/lib/campaigns'
import { useCampaign } from '@/stores/campaign'

const PipelineTab = lazy(() => import('@/components/lab/PipelineTab'))
const ScenarioTab = lazy(() => import('@/components/lab/ScenarioTab'))

type Tab = 'pipeline' | 'scenario'
const TABS: { value: Tab; label: string }[] = [{ value: 'pipeline', label: 'Pipeline' }, { value: 'scenario', label: 'Scenario' }]

/** Watch the analysis pipeline run, and test what-if scenarios on the evidence. */
export default function Laboratory() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'scenario' ? 'scenario' : 'pipeline' // in the address, so it survives a reload and can be shared
  const setTab = (next: Tab) => setParams(next === 'pipeline' ? {} : { tab: next }, { replace: true })
  const campaigns = useCampaigns()
  const { campaignId } = useCampaign()
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.[0]

  const header = <PageHeader title="Discovery Laboratory" subtitle="Watch the analysis pipeline run, and test what-if scenarios." />
  const tabs = <SegmentedControl<Tab> label="Laboratory view" value={tab} onChange={setTab} options={TABS} className="mb-4" />

  if (campaigns.isLoading) {
    return <>{header}{tabs}<Loading label="Loading the laboratory"><Skeleton className="h-[26rem] w-full rounded-card" /></Loading></>
  }
  if (campaigns.isError) {
    return (
      <>
        {header}
        {tabs}
        <Card className="py-14 text-center">
          <p role="alert" className="text-sm text-negative">{campaigns.error.message}</p>
          <Button className="mt-4" onClick={() => campaigns.refetch()}>Try again</Button>
        </Card>
      </>
    )
  }
  if (!campaign) {
    return (
      <>
        {header}
        <Card className="grid place-items-center gap-3 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-accent-tint text-accent"><FlaskConical className="size-6" aria-hidden /></span>
          <h2 className="text-lg font-semibold text-ink">Nothing to explore yet</h2>
          <p className="max-w-md text-sm text-muted">The laboratory works on a campaign. Create one, add sources and run the analysis.</p>
          <Link to="/onboarding" className="text-sm font-medium text-accent hover:underline">Set up a campaign</Link>
        </Card>
      </>
    )
  }
  return (
    <>
      {header}
      {tabs}
      <Suspense fallback={<Loading label="Loading"><ChartCardSkeleton className="h-96" /></Loading>}>
        {tab === 'pipeline' ? <PipelineTab campaignId={campaign.id} /> : <ScenarioTab campaignId={campaign.id} />}
      </Suspense>
    </>
  )
}
