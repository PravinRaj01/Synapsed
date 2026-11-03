import { buttonVariants } from '@/components/ui/buttonVariants'
import { NextSteps } from '@/components/ui/NextSteps'
import { ImpactHelp } from '@/components/ui/ScoringHelp'
import { Lightbulb } from 'lucide-react'
import { lazy, Suspense, useMemo, useState, type ComponentProps } from 'react'
import { Link, useParams } from 'react-router'
import { PainPointExplorer } from '@/components/explorer/PainPointExplorer'
import { ExportBar } from '@/components/report/ExportBar'
import { ProblemSpaceViews } from '@/components/report/ProblemSpaceViews'
import { SegmentHeatmap } from '@/components/report/SegmentHeatmap'
import { ThemesTable } from '@/components/report/ThemesTable'
import { SourceViewer } from '@/components/vault/SourceViewer'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { useCampaigns } from '@/lib/campaigns'
import type { Focus } from '@/lib/chat'
import { cardsByTheme } from '@/lib/explorer'
import { useRoadmap } from '@/lib/roadmap'
import { SORT_LABEL, sortThemes, type SortKey } from '@/lib/report'
import { useSegments, useThemes } from '@/lib/vault'
import { useCampaign } from '@/stores/campaign'
import { BoardSkeleton, ChartCardSkeleton, ListCardSkeleton, Loading } from '@/components/ui/Skeleton'

// The chart library is large, so the Insights Studio is only fetched when its tab is opened.
const InsightsStudio = lazy(() => import('@/components/insights/InsightsStudio'))
const BoardTab = lazy(() => import('@/components/board/BoardTab')) // and the drag library with it
const PersonasTab = lazy(() => import('@/components/personas/PersonasTab'))
const ExecutiveReportTab = lazy(() => import('@/components/executive/ExecutiveReport')) // and the PDF libraries load only when Download PDF is clicked

/** The pain-point explorer, with a link from each theme to its roadmap card. The roadmap is only asked for on this tab. */
function PainPoints(props: Omit<ComponentProps<typeof PainPointExplorer>, 'cards'>) {
  const roadmap = useRoadmap(props.campaignId)
  const cards = useMemo(() => cardsByTheme(roadmap.data ?? []), [roadmap.data])
  return <PainPointExplorer {...props} cards={cards} />
}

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

type View = 'problem-space' | 'pain-points' | 'insights' | 'board' | 'personas' | 'executive-report'
const HEADING: Record<View, { title: string; subtitle: string }> = {
  'problem-space': { title: 'Problem space', subtitle: 'Pain points that say the same thing are grouped into themes. Each is ranked by business impact, with the evidence behind it.' },
  'pain-points': { title: 'Problem space', subtitle: 'Every pain point and request, one by one, with the customer\u2019s own words. Filter it, search it, and open the source.' }, // the same page as the themes: they are its two views
  insights: { title: 'Insights Studio', subtitle: 'Charts of what customers said. Ask for one in plain words.' },
  board: { title: 'Roadmap board', subtitle: 'A Now / Next / Later board you can drag, and turn into PRDs.' },
  personas: { title: 'Personas', subtitle: 'Who your customers are, written from the evidence.' },
  'executive-report': { title: 'Executive report', subtitle: 'One page for stakeholders: how healthy the feedback is, what to do first and why. Save it as a PDF.' },
}

export default function Roadmap() {
  const tab = (useParams().view ?? 'problem-space') as View // the sub-page is in the address, so it survives a reload and can be shared
  const campaigns = useCampaigns()
  const { campaignId } = useCampaign()
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.[0]
  const themes = useThemes(campaign?.id)
  const segments = useSegments(campaign?.id)
  const [sort, setSort] = useState<SortKey>('impact')
  const [openSource, setOpenSource] = useState<{ id: string; focus: Focus | null } | null>(null)
  const showSource = (id: string, focus?: Focus | null) => setOpenSource({ id, focus: focus ?? null })
  const [today] = useState(() => new Date()) // for the printed heading
  const sorted = useMemo(() => sortThemes(themes.data ?? [], sort), [themes.data, sort])

  const header = (
    <PageHeader
      eyebrow="Roadmap"
      title={HEADING[tab].title}
      subtitle={HEADING[tab].subtitle}
      actions={campaign && sorted.length > 0 && tab === 'problem-space' ? <ExportBar campaign={campaign.name} themes={sorted} /> : undefined}
    />
  )

  if (campaigns.isLoading || (campaign && themes.isLoading)) {
    return (
      <>
        {header}
        {tab === 'insights' ? <StudioSkeleton /> : tab === 'board' ? <Loading label="Loading the board"><BoardSkeleton /></Loading> : tab === 'personas' ? <Loading label="Loading personas"><ListCardSkeleton rows={4} /></Loading> : <Loading label="Loading the report"><ListCardSkeleton rows={6} /></Loading>}
      </>
    )
  }
  const failed = campaigns.isError ? campaigns : themes.isError ? themes : null
  if (failed) {
    return (
      <>
        {header}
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
        <NextSteps icon={<Lightbulb className="size-6" aria-hidden />} title="No themes yet" actions={<Link to="/vault" className={buttonVariants({ variant: 'accent' })}>Open the Knowledge Vault</Link>}>
          The report is built from analysed sources. Add and approve sources in the Knowledge Vault, then run the analysis.
        </NextSteps>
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
          <p className="flex items-center gap-1 text-sm text-muted">{sorted.length} {sorted.length === 1 ? 'theme' : 'themes'}, ranked by <ImpactHelp /></p>
          <SegmentedControl<SortKey>
            label="Rank themes by"
            value={sort}
            onChange={setSort}
            options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ value: k, label: SORT_LABEL[k] }))}
          />
        </div>
        <ThemesTable themes={sorted} onOpenSource={showSource} />
        <SegmentHeatmap themes={sorted} />
      </div>
    </>
  )

  return (
    <>
      {header}
      {(tab === 'problem-space' || tab === 'pain-points') && <ProblemSpaceViews current={tab} />}
      {tab === 'insights' ? (
        <Suspense fallback={<StudioSkeleton />}>
          <InsightsStudio campaignId={campaign.id} />
        </Suspense>
      ) : tab === 'board' ? (
        <Suspense fallback={<Loading label="Loading the board"><BoardSkeleton /></Loading>}>
          <BoardTab campaignId={campaign.id} />
        </Suspense>
      ) : tab === 'pain-points' ? (
        <PainPoints
          campaignId={campaign.id}
          themes={sorted.map((t) => ({ id: t.id, label: t.label }))}
          segments={(segments.data ?? []).map((s) => ({ id: s.id, label: s.name }))}
          onOpenSource={showSource}
        />
      ) : tab === 'executive-report' ? (
        <Suspense fallback={<Loading label="Loading the report"><ListCardSkeleton rows={6} /></Loading>}>
          <ExecutiveReportTab campaignId={campaign.id} />
        </Suspense>
      ) : tab === 'personas' ? (
        <Suspense fallback={<Loading label="Loading personas"><ListCardSkeleton rows={4} /></Loading>}>
          <PersonasTab campaignId={campaign.id} segments={segments.data ?? []} onOpenSource={showSource} />
        </Suspense>
      ) : (
        report
      )}
      <SourceViewer id={openSource?.id ?? null} focus={openSource?.focus} segments={segments.data ?? []} onClose={() => setOpenSource(null)} />
    </>
  )
}
