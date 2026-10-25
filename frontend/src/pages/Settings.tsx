import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/PageHeader'
import { CampaignForm } from '@/components/settings/CampaignForm'
import { JiraCard } from '@/components/settings/JiraCard'
import { WorkspaceForm } from '@/components/settings/WorkspaceForm'
import { Card } from '@/components/ui/Card'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { useCampaigns } from '@/lib/campaigns'
import { useActiveWorkspaceId, useCanManage, useWorkspaces } from '@/lib/workspaces'
import { useCampaign } from '@/stores/campaign'

type Tab = 'workspace' | 'campaign' | 'integrations'
const TABS: { value: Tab; label: string }[] = [
  { value: 'workspace', label: 'Workspace' },
  { value: 'campaign', label: 'Campaign' },
  { value: 'integrations', label: 'Integrations' },
]

const RETURN_MESSAGES: Record<string, ['success' | 'error' | 'info', string]> = {
  connected: ['success', 'Atlassian is connected.'],
  'choose-site': ['info', 'Atlassian is connected. Choose which Jira site to use.'],
  cancelled: ['info', 'Nothing was connected: the Atlassian sign-in was cancelled.'],
  'no-site': ['error', 'That Atlassian account has no Jira site to connect.'],
  forbidden: ['error', 'Only an owner or PM can connect Jira.'],
  error: ['error', 'Atlassian could not sign you in. Try again.'],
}

export default function Settings() {
  const workspaceId = useActiveWorkspaceId()
  const workspaces = useWorkspaces()
  const campaigns = useCampaigns()
  const campaignId = useCampaign((s) => s.campaignId)
  const canManage = useCanManage()
  const [params, setParams] = useSearchParams()
  const result = params.get('jira')
  const asked = params.get('tab')
  // Coming back from Atlassian lands on Integrations; otherwise the tab is in the address so a reload keeps it.
  const tab: Tab = asked === 'campaign' || asked === 'integrations' ? asked : result ? 'integrations' : 'workspace'
  const setTab = (next: Tab) => setParams(next === 'workspace' ? {} : { tab: next }, { replace: true })

  // Coming back from Atlassian: say how it went once, then tidy the address.
  useEffect(() => {
    if (!result) return
    const [kind, text] = RETURN_MESSAGES[result] ?? RETURN_MESSAGES.error
    toast[kind](text)
    setParams({ tab: 'integrations' }, { replace: true })
  }, [result, setParams])

  const workspace = workspaces.data?.find((w) => w.id === workspaceId)
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.find((c) => c.workspace_id === workspaceId)
  const loading = workspaces.isLoading || campaigns.isLoading

  let body
  if (loading) body = <Skeleton className="h-64 w-full" />
  else if (!workspace || !workspaceId) body = <Card><p className="text-sm text-muted">Create a workspace first, then change its setup here.</p></Card>
  else if (tab === 'workspace') body = <WorkspaceForm workspace={workspace} canManage={canManage} />
  else if (tab === 'campaign') body = campaign ? <CampaignForm campaign={campaign} canManage={canManage} /> : <Card><p className="text-sm text-muted">There is no campaign yet. Start one from the dashboard.</p></Card>
  else body = <JiraCard workspaceId={workspaceId} />

  return (
    <>
      <PageHeader title="Settings" subtitle={workspace ? `Everything you set up for ${workspace.name}.` : 'Everything you set up for your workspace.'} />
      <SegmentedControl<Tab> label="Settings section" value={tab} onChange={setTab} options={TABS} className="mb-4" />
      <div className="max-w-2xl">{body}</div>
    </>
  )
}
