import { AlertTriangle, BookOpenCheck, FlaskConical, Flame, Lightbulb, Map, Plus, Sparkles, Upload, Users, Wand2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Anomalies } from '@/components/dashboard/Anomalies'
import { GettingStarted } from '@/components/dashboard/GettingStarted'
import { QuickChat } from '@/components/dashboard/QuickChat'
import { RecentActivity } from '@/components/dashboard/RecentActivity'
import { SentimentCard } from '@/components/dashboard/SentimentCard'
import { SuggestedActions } from '@/components/dashboard/SuggestedActions'
import { TopThemes } from '@/components/dashboard/TopThemes'
import { SegmentShare, WeeklyTrend } from '@/components/dashboard/Trends'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { NextSteps } from '@/components/ui/NextSteps'
import { Card } from '@/components/ui/Card'
import { StatsCard } from '@/components/ui/StatsCard'
import { useCampaigns } from '@/lib/campaigns'
import { greeting, percentChange, suggestedActions } from '@/lib/onboarding'
import { firstName, useSession } from '@/lib/session'
import { InviteCards } from '@/components/members/InviteCards'
import { useMyInvites } from '@/lib/members'
import { pendingInvite } from '@/lib/pendingInvite'
import { useCanContribute, useCanManage, useLoadDemo, useOverview, useWorkspaces } from '@/lib/workspaces'
import { useCampaign } from '@/stores/campaign'
import { useNewCampaign } from '@/stores/newCampaign'
import { ChartCardSkeleton, FadeIn, Loading, StatCardsSkeleton } from '@/components/ui/Skeleton'

const FILLS = [
  { title: 'What needs your attention', text: 'Critical pain points, warnings about themes that jumped this week, and what to do first.' },
  { title: 'Your research', text: 'How many sources and insights you have, your top themes and how customers feel.' },
  { title: 'Trends', text: 'Pain points week by week and which customer groups raise them.' },
] as const

function Message({ icon, title, children, actions }: { icon: ReactNode; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <Card className="grid place-items-center gap-3 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-accent-tint text-accent">{icon}</span>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="max-w-md text-sm text-muted">{children}</p>}
      {actions && <div className="mt-2 flex flex-wrap justify-center gap-2">{actions}</div>}
    </Card>
  )
}

/** A named group on the page (a heading and what it is for), so related cards read together. */
function Region({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const id = `region-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`
  return (
    <section aria-labelledby={id} className="space-y-4">
      <div>
        <h2 id={id} className="text-lg font-semibold text-ink">{title}</h2>
        <p className="text-sm text-muted">{hint}</p>
      </div>
      {children}
    </section>
  )
}

function DashboardSkeleton() {
  return (
    <Loading label="Loading your dashboard" className="space-y-4">
      <StatCardsSkeleton />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCardSkeleton className="h-72 lg:col-span-2" />
        <ChartCardSkeleton className="h-72" />
      </div>
    </Loading>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()
  const { data: user } = useSession()
  const invites = useMyInvites()
  const workspaces = useWorkspaces()
  const campaigns = useCampaigns()
  const { campaignId } = useCampaign()
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.[0]
  const overview = useOverview(campaign?.id)
  const loadDemo = useLoadDemo()
  const showNewCampaign = useNewCampaign((s) => s.show)
  const canManage = useCanManage() // new campaigns and the demo sandbox are for an owner or PM
  const canContribute = useCanContribute() // uploading data

  const header = (
    <PageHeader
      title={`${greeting()}, ${user ? firstName(user) : 'there'}`}
      subtitle="Stay on top of your research, monitor progress and track what customers are saying."
      actions={
        canManage ? (
          <Button variant="secondary" onClick={showNewCampaign}>
            <Plus className="size-4" aria-hidden /> New campaign
          </Button>
        ) : undefined
      }
    />
  )

  // Someone who opened an invite link before signing in goes back to it.
  const waiting = pendingInvite()
  if (waiting) return <Navigate to={`/invite/${waiting}`} replace />

  // A first-time user has nothing to look at yet: set them up instead, unless someone has already invited them.
  if (workspaces.isSuccess && workspaces.data.length === 0) {
    // Wait until both lists are fresh: right after someone joins, the old empty workspace list is still cached while it loads again.
    if (workspaces.isFetching || invites.isFetching || (!invites.isSuccess && !invites.isError)) return <DashboardSkeleton />
    if (invites.data && invites.data.length > 0) {
      return (
        <>
          <PageHeader title="You have an invitation" subtitle="Join the workspace you were invited to, or start one of your own." />
          <InviteCards invites={invites.data} />
          <div className="mt-4"><Button variant="secondary" onClick={() => navigate('/onboarding')}>Start my own workspace instead</Button></div>
        </>
      )
    }
    return <Navigate to="/onboarding" replace />
  }

  const failed = workspaces.isError ? workspaces : campaigns.isError ? campaigns : overview.isError ? overview : null
  if (failed) {
    return (
      <>
        {header}
        <Message icon={<Sparkles className="size-6" />} title="We could not load your dashboard" actions={<Button onClick={() => failed.refetch()}>Try again</Button>}>
          {failed.error instanceof Error ? failed.error.message : 'Something went wrong.'}
        </Message>
      </>
    )
  }

  if (workspaces.isLoading || campaigns.isLoading || (campaign && overview.isLoading)) {
    return (
      <>
        {header}
        <DashboardSkeleton />
      </>
    )
  }

  if (!campaign || !overview.data) {
    return (
      <>
        {header}
        <Message icon={<Sparkles className="size-6" />} title="Let's set up a campaign" actions={<Button onClick={() => navigate('/onboarding')}>Create a campaign</Button>}>
          A campaign groups the interviews, tickets and surveys for one research question.
        </Message>
      </>
    )
  }

  const o = overview.data
  const empty = o.resources.total === 0

  async function demo() {
    try {
      await loadDemo.mutateAsync(campaign!.id)
      toast.success('Demo sandbox loaded.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The demo could not be loaded.')
    }
  }

  return (
    <>
      {header}
      <InviteCards invites={invites.data ?? []} />
      <GettingStarted overview={o} />
      {empty ? (
        <NextSteps
          heading="What will fill this page"
          items={FILLS}
          numbered={false}
          icon={<BookOpenCheck className="size-6" />}
          title="This campaign has no sources yet"
          actions={
            <>
              {canManage && (
                <Button variant="accent" loading={loadDemo.isPending} onClick={demo}>
                  <FlaskConical className="size-4" aria-hidden /> Load the demo sandbox
                </Button>
              )}
              {canContribute && (
                <Button variant="secondary" onClick={() => navigate('/vault')}>
                  <Upload className="size-4" aria-hidden /> Upload my data
                </Button>
              )}
            </>
          }
        >
          Add interviews, tickets or surveys, or explore with about forty invented sources over eight weeks that are already analysed.
        </NextSteps>
      ) : (
        <FadeIn className="space-y-8">
          <Region title="What needs your attention" hint="Where to look first.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatsCard hero title="Critical pain points" value={o.critical} icon={Flame} hint="severity 4 or 5 out of 5" />
              <StatsCard title="Feature requests" value={o.feature_requests} icon={Wand2} hint="asked for something new" />
              <StatsCard title="Anomaly warnings" value={o.anomalies.length} icon={AlertTriangle} hint={o.enough_history ? 'themes that changed this week' : 'needs two weeks of history'} />
              <StatsCard title="Top customer segment" value={o.top_segment?.name ?? 'None yet'} icon={Users} hint={o.top_segment ? `${o.top_segment.insights} pain points` : 'set segments on your sources'} />
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Anomalies anomalies={o.anomalies} enoughHistory={o.enough_history} />
              <SuggestedActions actions={suggestedActions(o)} />
            </div>
          </Region>

          <Region title="Your research" hint="What has been collected and found.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatsCard title="Insights found" value={o.insights} icon={Lightbulb} change={percentChange(o.trend.insights.current, o.trend.insights.previous)} hint={`vs previous ${o.trend.days} days`} />
              <StatsCard title="Sources indexed" value={o.resources.approved} icon={BookOpenCheck} change={percentChange(o.trend.resources.current, o.trend.resources.previous)} hint={o.resources.staged ? `${o.resources.staged} awaiting approval` : undefined} />
              <StatsCard title="Themes" value={o.themes} icon={Sparkles} change={percentChange(o.trend.themes.current, o.trend.themes.previous)} />
              <StatsCard title="Roadmap items" value={o.roadmap_items} icon={Map} hint={`${o.segments} customer ${o.segments === 1 ? 'segment' : 'segments'}`} />
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2"><TopThemes themes={o.top_themes} /></div>
              <SentimentCard sentiment={o.sentiment} />
            </div>
          </Region>

          <Region title="Trends" hint="How it is moving.">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2"><WeeklyTrend weekly={o.weekly} /></div>
              <SegmentShare shares={o.segment_shares} />
            </div>
            <RecentActivity resources={o.recent_resources} />
          </Region>
          {o.telemetry.calls > 0 && (
            <p className="px-1 text-xs text-muted">
              Models used so far: {o.telemetry.calls.toLocaleString()} calls, {o.telemetry.tokens.toLocaleString()} tokens
              {o.telemetry.fallbacks ? `, ${o.telemetry.fallbacks} provider switches` : ''}. <Link to="/laboratory/builder" className="text-accent hover:underline">Open the Laboratory</Link>
            </p>
          )}
        </FadeIn>
      )}
      <QuickChat key={campaign.id} campaignId={campaign.id} disabled={empty} />
    </>
  )
}
