import { Lightbulb } from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ExportBar } from '@/components/report/ExportBar'
import { SegmentHeatmap } from '@/components/report/SegmentHeatmap'
import { ThemesTable } from '@/components/report/ThemesTable'
import { SourceViewer } from '@/components/vault/SourceViewer'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { useCampaigns } from '@/lib/campaigns'
import { SORT_LABEL, sortThemes, type SortKey } from '@/lib/report'
import { useSegments, useThemes } from '@/lib/vault'
import { useCampaign } from '@/stores/campaign'
import { BoardSkeleton, ChartCardSkeleton, ListCardSkeleton, Loading } from '@/components/ui/Skeleton'

// The chart library is large, so the Insights Studio is only fetched when its tab is opened.
const InsightsStudio = lazy(() => import('@/components/insights/InsightsStudio'))
const BoardTab = lazy(() => import('@/components/board/BoardTab')) // and the drag library with it
const PersonasTab = lazy(() => import('@/components/personas/PersonasTab'))

/** What the studio looks like before it has arrived: a wide chart and a grid of smaller ones. */
function StudioSkeleton() {
  return (
    <Loading label="Loading the studio" className="space-y-4">
      <ChartCardSkeleton className="h-96" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCardSkeleton />
        <ChartCardSkeleton />
      </div>
    </Loading>
  )
}

type Tab = 'report' | 'insights' | 'board' | 'personas'
const TABS: { value: Tab; label: string }[] = [{ value: 'report', label: 'Problem space' }, { value: 'insights', label: 'Insights Studio' }, { value: 'board', label: 'Roadmap board' }, { value: 'personas', label: 'Personas' }]

export default function Roadmap() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = asked === 'insights' || asked === 'board' || asked === 'personas' ? asked : 'report' // the tab is in the address, so it survives a reload and can be shared
  const setTab = (next: Tab) => setParams(next === 'report' ? {} : { tab: next }, { replace: true })
  const campaigns = useCampaigns()
  const { campaignId } = useCampaign()
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.[0]
  const themes = useThemes(campaign?.id)
  const segments = useSegments(campaign?.id)
  const [sort, setSort] = useState<SortKey>('impact')
  const [openSource, setOpenSource] = useState<string | null>(null)
  const [today] = useState(() => new Date()) // for the printed heading
  const sorted = useMemo(() => sortThemes(themes.data ?? [], sort), [themes.data, sort])

  const header = (
    <PageHeader
      title="Roadmap"
      subtitle="The problem space report, insights studio, a Now / Next / Later board and who your customers are."
      actions={campaign && sorted.length > 0 && tab === 'report' ? <ExportBar campaign={campaign.name} themes={sorted} /> : undefined}
    />
  )

  // The tabs are there from the start, so they do not pop in when the data arrives; the placeholder matches the tab.
  const tabs = <SegmentedControl<Tab> label="Roadmap view" value={tab} onChange={setTab} options={TABS} className="mb-4 print:hidden" />

  if (campaigns.isLoading || (campaign && themes.isLoading)) {
    return (
      <>
        {header}
        {tabs}
        {tab === 'insights' ? <StudioSkeleton /> : tab === 'board' ? <Loading label="Loading the board"><BoardSkeleton /></Loading> : tab === 'personas' ? <Loading label="Loading personas"><ListCardSkeleton rows={4} /></Loading> : <Loading label="Loading the report"><ListCardSkeleton rows={6} /></Loading>}
      </>
    )
  }
  const failed = campaigns.isError ? campaigns : themes.isError ? themes : null
  if (failed) {
    return (
      <>
        {header}
        {tabs}
        <Card className="py-14 text-center">
          <p role="alert" className="text-sm text-negative">{failed.error?.message}</p>
          <Button className="mt-4" onClick={() => failed.refetch()}>Try again</Button>
        </Card>
      </>
    )
  }
  if (!campaign || sorted.length === 0) {
    return (
      <>
        {header}
        {tabs}
        <Card className="grid place-items-center gap-3 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-accent-tint text-accent"><Lightbulb className="size-6" aria-hidden /></span>
          <h2 className="text-lg font-semibold text-ink">No themes yet</h2>
          <p className="max-w-md text-sm text-muted">The report is built from analysed sources. Add and approve sources in the Knowledge Vault, then run the analysis.</p>
          <Link to="/vault" className="text-sm font-medium text-accent hover:underline">Open the Knowledge Vault</Link>
        </Card>
      </>
    )
  }

  const report = (
    <>
      <div className="mb-6 hidden print:block">
        <h2 className="text-xl font-semibold">Problem space report: {campaign.name}</h2>
        <p className="text-sm text-muted">{today.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. Business impact is customer weight × severity, scaled so the strongest theme is 100.</p>
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <p className="text-sm text-muted">{sorted.length} {sorted.length === 1 ? 'theme' : 'themes'}, ranked by</p>
          <SegmentedControl<SortKey>
            label="Rank themes by"
            value={sort}
            onChange={setSort}
            options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ value: k, label: SORT_LABEL[k] }))}
          />
        </div>
        <ThemesTable themes={sorted} onOpenSource={setOpenSource} />
        <SegmentHeatmap themes={sorted} />
      </div>
    </>
  )

  return (
    <>
      {header}
      {tabs}
      {tab === 'insights' ? (
        <Suspense fallback={<StudioSkeleton />}>
          <InsightsStudio campaignId={campaign.id} />
        </Suspense>
      ) : tab === 'board' ? (
        <Suspense fallback={<Loading label="Loading the board"><BoardSkeleton /></Loading>}>
          <BoardTab campaignId={campaign.id} />
        </Suspense>
      ) : tab === 'personas' ? (
        <Suspense fallback={<Loading label="Loading personas"><ListCardSkeleton rows={4} /></Loading>}>
          <PersonasTab campaignId={campaign.id} segments={segments.data ?? []} onOpenSource={setOpenSource} />
        </Suspense>
      ) : (
        report
      )}
      <SourceViewer id={openSource} segments={segments.data ?? []} onClose={() => setOpenSource(null)} />
    </>
  )
}
