import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/PageHeader'
import { CampaignForm } from '@/components/settings/CampaignForm'
import { DeleteCampaign } from '@/components/settings/DeleteCampaign'
import { SettingsHelp } from '@/components/settings/SettingsHelp'
import { JiraCard } from '@/components/settings/JiraCard'
import { AiModelsCard } from '@/components/settings/AiModelsCard'
import { NotionCard } from '@/components/settings/NotionCard'
import { NotificationsCard } from '@/components/settings/NotificationsCard'
import { WorkspaceForm } from '@/components/settings/WorkspaceForm'
import { Card } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { MembersCard } from '@/components/settings/MembersCard'
import { useCampaigns } from '@/lib/campaigns'
import { useActiveWorkspaceId, useCanManage, useWorkspaces } from '@/lib/workspaces'
import { useCampaign } from '@/stores/campaign'

type View = 'workspace' | 'members' | 'campaign' | 'integrations' | 'ai-models' | 'notifications'
const TITLE: Record<View, string> = { workspace: 'Workspace', members: 'Members', campaign: 'Campaign', integrations: 'Integrations', 'ai-models': 'AI models', notifications: 'Notifications' }

const RETURN_MESSAGES: Record<string, ['success' | 'error' | 'info', string]> = {
  connected: ['success', 'Atlassian is connected.'],
  'choose-site': ['info', 'Atlassian is connected. Choose which Jira site to use.'],
  cancelled: ['info', 'Nothing was connected: the Atlassian sign-in was cancelled.'],
  'no-site': ['error', 'That Atlassian account has no Jira site to connect.'],
  forbidden: ['error', 'Only an owner or PM can connect Jira.'],
  error: ['error', 'Atlassian could not sign you in. Try again.'],
}

const NOTION_MESSAGES: Record<string, ['success' | 'error' | 'info', string]> = {
  connected: ['success', 'Notion is connected.'],
  cancelled: ['info', 'Nothing was connected: the Notion sign-in was cancelled.'],
  forbidden: ['error', 'Only an owner or PM can connect Notion.'],
  error: ['error', 'Notion could not sign you in. Try again.'],
}

export default function Settings() {
  const workspaceId = useActiveWorkspaceId()
  const workspaces = useWorkspaces()
  const campaigns = useCampaigns()
  const campaignId = useCampaign((s) => s.campaignId)
  const canManage = useCanManage()
  const [params, setParams] = useSearchParams()
  const result = params.get('jira')
  const notionResult = params.get('notion')
  const view = useParams().view
  // The sub-page is in the address so a reload keeps it; coming back from Atlassian lands on Integrations.
  const tab: View = view === 'members' || view === 'campaign' || view === 'integrations' || view === 'ai-models' || view === 'notifications' ? view : 'workspace'

  // Coming back from Atlassian or Notion: say how it went once, then tidy the address.
  useEffect(() => {
    if (!result && !notionResult) return
    const [kind, text] = result ? (RETURN_MESSAGES[result] ?? RETURN_MESSAGES.error) : (NOTION_MESSAGES[notionResult!] ?? NOTION_MESSAGES.error)
    toast[kind](text)
    setParams({}, { replace: true })
  }, [result, notionResult, setParams])

  const workspace = workspaces.data?.find((w) => w.id === workspaceId)
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.find((c) => c.workspace_id === workspaceId)
  const loading = workspaces.isLoading || campaigns.isLoading

  let body
  if (loading) body = <Skeleton className="h-64 w-full" />
  else if (!workspace || !workspaceId) body = <Card><p className="text-sm text-muted">Create a workspace first, then change its setup here.</p></Card>
  else if (tab === 'workspace') body = <WorkspaceForm workspace={workspace} canManage={canManage} />
  else if (tab === 'members') body = <MembersCard workspaceId={workspaceId} myRole={workspace.role} />
  else if (tab === 'campaign') body = campaign ? <div className="space-y-4"><CampaignForm campaign={campaign} canManage={canManage} />{canManage && <DeleteCampaign campaign={campaign} />}</div> : <Card><p className="text-sm text-muted">There is no campaign yet. Start one from the dashboard.</p></Card>
  else if (tab === 'notifications') body = <NotificationsCard />
  else if (tab === 'ai-models') body = <AiModelsCard workspaceId={workspaceId} />
  else body = <div className="space-y-6"><JiraCard workspaceId={workspaceId} /><NotionCard workspaceId={workspaceId} /></div>

  return (
    <>
      <PageHeader eyebrow="Settings" title={TITLE[tab]} subtitle={workspace ? `Everything you set up for ${workspace.name}.` : 'Everything you set up for your workspace.'} />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,40rem)_1fr] lg:items-start">
        <div>{body}</div>
        {!loading && workspace && <SettingsHelp view={tab} />}
      </div>
    </>
  )
}
