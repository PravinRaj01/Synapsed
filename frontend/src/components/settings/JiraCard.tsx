import { CheckCircle2, Plug, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { Field, inputClass } from '@/components/ui/Field'
import { Skeleton, SkeletonText } from '@/components/ui/Skeleton'
import {
  useChooseSite, useConnectJira, useDisconnectJira, useIntegrations, useIssueTypes, useJiraProjects, useJiraSites, useSetTarget,
} from '@/lib/integrations'

const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message : fallback)

function SitePicker({ workspaceId }: { workspaceId: string }) {
  const sites = useJiraSites(workspaceId, true)
  const choose = useChooseSite(workspaceId)
  const [picked, setPicked] = useState('')
  if (sites.isLoading) return <Skeleton className="h-11 w-full" />
  if (sites.isError) return <p role="alert" className="text-sm text-negative">{sites.error.message}</p>
  const value = picked || sites.data?.[0]?.id || ''
  return (
    <div className="space-y-3">
      <Field label="Jira site" hint="Your Atlassian account has more than one. PRDs go to the one you pick.">
        <select className={inputClass} value={value} onChange={(e) => setPicked(e.target.value)}>
          {sites.data?.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.url.replace('https://', '')})</option>)}
        </select>
      </Field>
      <Button loading={choose.isPending} disabled={!value} onClick={() => choose.mutate(value, { onError: (e) => fail(e, 'The site could not be saved.') })}>Use this site</Button>
    </div>
  )
}

function ProjectPicker({ workspaceId, current, onDone }: { workspaceId: string; current?: { project: string | null; type: string | null }; onDone?: () => void }) {
  const projects = useJiraProjects(workspaceId, true)
  const [project, setProject] = useState(current?.project ?? '')
  const projectKey = project || projects.data?.[0]?.key || null
  const types = useIssueTypes(workspaceId, projectKey)
  const [type, setType] = useState(current?.type ?? '')
  const save = useSetTarget(workspaceId)
  if (projects.isLoading) return <Skeleton className="h-11 w-full" />
  if (projects.isError) return <p role="alert" className="text-sm text-negative">{projects.error.message}</p>
  if (!projects.data?.length) return <p className="text-sm text-muted">This Jira site has no projects this account can see.</p>
  const typeNames = types.data?.map((t) => t.name) ?? []
  const typeValue = typeNames.includes(type) ? type : (typeNames.includes('Task') ? 'Task' : typeNames[0] ?? '')
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Project">
          <select className={inputClass} value={projectKey ?? ''} onChange={(e) => { setProject(e.target.value); setType('') }}>
            {projects.data.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
          </select>
        </Field>
        <Field label="Issue type" error={types.isError ? types.error.message : undefined}>
          <select className={inputClass} value={typeValue} disabled={!typeNames.length} onChange={(e) => setType(e.target.value)}>
            {typeNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      </div>
      <div className="flex gap-2">
        <Button
          loading={save.isPending}
          disabled={!projectKey || !typeValue}
          onClick={() => save.mutate({ project_key: projectKey!, issue_type: typeValue }, {
            onSuccess: () => { toast.success('Jira is ready. PRDs will go to this project.'); onDone?.() },
            onError: (e) => fail(e, 'The project could not be saved.'),
          })}
        >
          Save
        </Button>
        {onDone && <Button variant="ghost" onClick={onDone}>Cancel</Button>}
      </div>
    </div>
  )
}

/** The Jira integration for a workspace: connect with Atlassian, choose where PRDs go, disconnect. Owners and PMs manage it. */
export function JiraCard({ workspaceId }: { workspaceId: string }) {
  const integrations = useIntegrations(workspaceId)
  const connect = useConnectJira(workspaceId)
  const disconnect = useDisconnectJira(workspaceId)
  const [changing, setChanging] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const jira = integrations.data?.jira

  const signIn = (label: string) => (
    <Button loading={connect.isPending} onClick={() => connect.mutate(undefined, { onError: (e) => fail(e, 'Atlassian could not be reached.') })}>
      <Plug className="size-4" aria-hidden /> {label}
    </Button>
  )

  let body
  if (integrations.isLoading) {
    body = <div role="status" aria-label="Loading Jira settings"><SkeletonText lines={2} /></div>
  } else if (integrations.isError || !jira) {
    body = (
      <p role="alert" className="text-sm text-negative">
        {integrations.error?.message ?? 'Jira settings could not be loaded.'}{' '}
        <button className="underline" onClick={() => integrations.refetch()}>Try again</button>
      </p>
    )
  } else if (!jira.available) {
    body = <p className="text-sm text-muted">Jira is not set up on this server yet, so it cannot be connected.</p>
  } else if (jira.status === 'not_connected') {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-muted">Send PRDs to your own Jira as issues. You sign in with Atlassian and choose a site and project; Synapsed never sees your password.</p>
        {jira.can_manage ? signIn('Connect Jira') : <p className="text-sm text-muted">Ask an owner or PM of this workspace to connect Jira.</p>}
      </div>
    )
  } else if (jira.status === 'reconnect') {
    body = (
      <div className="space-y-3">
        <p className="flex items-start gap-2 text-sm text-warning"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Atlassian no longer accepts this connection (it was removed, or has not been used for a long time).</p>
        {jira.can_manage ? signIn('Reconnect Jira') : <p className="text-sm text-muted">Ask an owner or PM of this workspace to reconnect Jira.</p>}
      </div>
    )
  } else if (jira.status === 'needs_site') {
    body = jira.can_manage ? <SitePicker workspaceId={workspaceId} /> : <p className="text-sm text-muted">Jira is half set up. An owner or PM needs to choose the site.</p>
  } else if (jira.status === 'needs_project') {
    body = jira.can_manage
      ? <div className="space-y-3"><p className="text-sm text-muted">Connected to <strong className="text-ink">{jira.site_name}</strong>. Choose where PRDs go.</p><ProjectPicker workspaceId={workspaceId} /></div>
      : <p className="text-sm text-muted">Jira is half set up. An owner or PM needs to choose the project.</p>
  } else {
    body = (
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm text-ink"><CheckCircle2 className="size-4 shrink-0 text-positive" aria-hidden /> <span>PRDs are sent to <strong>{jira.project_name} ({jira.project_key})</strong> on {jira.site_name} as {jira.issue_type} issues.</span></p>
        {jira.can_manage && (changing ? (
          <ProjectPicker workspaceId={workspaceId} current={{ project: jira.project_key, type: jira.issue_type }} onDone={() => setChanging(false)} />
        ) : confirming ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">Disconnect Jira from this workspace? Issues already created stay in Jira. To remove Synapsed&apos;s access completely, also remove it under connected apps in your Atlassian account.</p>
            <div className="flex gap-2">
              <Button variant="secondary" loading={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onSuccess: () => { setConfirming(false); toast.success('Jira disconnected.') }, onError: (e) => fail(e, 'It could not be disconnected.') })}>Yes, disconnect</Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>Keep it</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>Change project</Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>Disconnect</Button>
          </div>
        ))}
      </div>
    )
  }

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Jira</h2>
        {jira?.available && jira.status === 'connected' && <Chip tone="positive">Connected</Chip>}
        {jira?.available && jira.status === 'reconnect' && <Chip tone="warning">Needs reconnecting</Chip>}
      </div>
      {body}
    </Card>
  )
}
