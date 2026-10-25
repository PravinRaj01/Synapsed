import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/PageHeader'
import { JiraCard } from '@/components/settings/JiraCard'
import { Card } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { useActiveWorkspaceId } from '@/lib/integrations'
import { useWorkspaces } from '@/lib/workspaces'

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
  const [params, setParams] = useSearchParams()
  const result = params.get('jira')

  // Coming back from Atlassian: say how it went once, then tidy the address.
  useEffect(() => {
    if (!result) return
    const [kind, text] = RETURN_MESSAGES[result] ?? RETURN_MESSAGES.error
    toast[kind](text)
    setParams((p) => { p.delete('jira'); p.delete('workspace'); return p }, { replace: true })
  }, [result, setParams])

  const workspace = workspaces.data?.find((w) => w.id === workspaceId)
  return (
    <>
      <PageHeader title="Settings" subtitle={workspace ? `Integrations for ${workspace.name}.` : 'Integrations for your workspace.'} />
      <section aria-labelledby="integrations-title" className="max-w-2xl space-y-4">
        <h2 id="integrations-title" className="text-sm font-medium text-muted">Integrations</h2>
        {workspaceId ? <JiraCard workspaceId={workspaceId} /> : workspaces.isLoading ? <Skeleton className="h-32 w-full" /> : <Card><p className="text-sm text-muted">Create a workspace first, then connect your tools here.</p></Card>}
      </section>
    </>
  )
}
