import { CheckCircle2, Plug, Search, TriangleAlert } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { Field, inputClass } from '@/components/ui/Field'
import { Skeleton, SkeletonText } from '@/components/ui/Skeleton'
import { useDebounced } from '@/lib/chartBatcher'
import { useConnectNotion, useDisconnectNotion, useIntegrations, useNotionPages, useSetNotionTarget } from '@/lib/integrations'

const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message : fallback)

/** Choose the Notion page that new pages are created under, from the pages the person shared with Synapsed. */
function PagePicker({ workspaceId, onDone, onReconnect }: { workspaceId: string; onDone?: () => void; onReconnect: () => void }) {
  const [text, setText] = useState('')
  const query = useDebounced(text.trim())
  const pages = useNotionPages(workspaceId, query, true)
  const save = useSetNotionTarget(workspaceId)
  const queryClient = useQueryClient()
  // A page list Notion refused usually means the grant was lost: the server has marked it, so look again and the card offers to reconnect.
  useEffect(() => {
    if (pages.isError) void queryClient.invalidateQueries({ queryKey: ['integrations', workspaceId] })
  }, [pages.isError, queryClient, workspaceId])
  const [picked, setPicked] = useState('')
  const chosen = picked || pages.data?.[0]?.id || ''

  return (
    <div className="space-y-3">
      <Field label="Find a page" hint="Only pages you shared with Synapsed on Notion's screen are listed.">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input className={`${inputClass} pl-10`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Part of the page title" />
        </div>
      </Field>
      {pages.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : pages.isError ? (
        <p role="alert" className="text-sm text-negative">{pages.error.message}</p>
      ) : !pages.data?.length ? (
        <div className="space-y-2">
          <p className="text-sm text-muted">{query ? `No shared page matches “${query}”.` : 'Synapsed cannot see any page yet.'} On Notion's screen, tick the page you want PRDs to go under, then connect again.</p>
          <Button variant="secondary" size="sm" onClick={onReconnect}><Plug className="size-3.5" aria-hidden /> Connect again to pick pages</Button>
        </div>
      ) : (
        <fieldset className="max-h-56 space-y-1 overflow-y-auto rounded-inner bg-inner p-2">
          <legend className="sr-only">Pages</legend>
          {pages.data.map((p) => (
            <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-inner px-2 py-1.5 text-sm text-ink hover:bg-card">
              <input type="radio" name="notion-page" value={p.id} checked={chosen === p.id} onChange={() => setPicked(p.id)} />
              <span className="min-w-0 truncate">{p.title}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex gap-2">
        <Button
          loading={save.isPending}
          disabled={!chosen}
          onClick={() => save.mutate(chosen, { onSuccess: () => { toast.success('Notion is ready. Pages will be made under it.'); onDone?.() }, onError: (e) => fail(e, 'The page could not be saved.') })}
        >
          Use this page
        </Button>
        {onDone && <Button variant="ghost" onClick={onDone}>Cancel</Button>}
      </div>
    </div>
  )
}

/** The Notion integration for a workspace: connect with Notion, choose the page, disconnect. Owners and PMs manage it. */
export function NotionCard({ workspaceId }: { workspaceId: string }) {
  const integrations = useIntegrations(workspaceId)
  const connect = useConnectNotion(workspaceId)
  const disconnect = useDisconnectNotion(workspaceId)
  const [changing, setChanging] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const notion = integrations.data?.notion

  const signIn = (label: string) => (
    <Button loading={connect.isPending} onClick={() => connect.mutate(undefined, { onError: (e) => fail(e, 'Notion could not be reached.') })}>
      <Plug className="size-4" aria-hidden /> {label}
    </Button>
  )

  let body
  if (integrations.isLoading) {
    body = <div role="status" aria-label="Loading Notion settings"><SkeletonText lines={2} /></div>
  } else if (integrations.isError || !notion) {
    body = (
      <p role="alert" className="text-sm text-negative">
        {integrations.error?.message ?? 'Notion settings could not be loaded.'}{' '}
        <button className="underline" onClick={() => integrations.refetch()}>Try again</button>
      </p>
    )
  } else if (!notion.available) {
    body = <p className="text-sm text-muted">Notion is not set up on this server yet, so it cannot be connected.</p>
  } else if (notion.status === 'not_connected') {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-muted">Send PRDs and the executive report to your own Notion as pages. You sign in on Notion's own screen and pick the pages Synapsed may use; it never sees your password or your other pages.</p>
        {notion.can_manage ? signIn('Connect Notion') : <p className="text-sm text-muted">Ask an owner or PM of this workspace to connect Notion.</p>}
      </div>
    )
  } else if (notion.status === 'reconnect') {
    body = (
      <div className="space-y-3">
        <p className="flex items-start gap-2 text-sm text-warning"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Notion no longer accepts this connection (it was removed from your Notion settings).</p>
        {notion.can_manage ? signIn('Reconnect Notion') : <p className="text-sm text-muted">Ask an owner or PM of this workspace to reconnect Notion.</p>}
      </div>
    )
  } else if (notion.status === 'needs_page') {
    body = notion.can_manage
      ? <div className="space-y-3"><p className="text-sm text-muted">Connected to <strong className="text-ink">{notion.workspace_name}</strong>. Choose the page new pages go under.</p><PagePicker workspaceId={workspaceId} onReconnect={() => connect.mutate()} /></div>
      : <p className="text-sm text-muted">Notion is half set up. An owner or PM needs to choose the page.</p>
  } else {
    body = (
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm text-ink"><CheckCircle2 className="size-4 shrink-0 text-positive" aria-hidden /> <span>PRDs and the report are sent to <strong>{notion.page_title}</strong> in {notion.workspace_name}.</span></p>
        {notion.can_manage && (changing ? (
          <PagePicker workspaceId={workspaceId} onDone={() => setChanging(false)} onReconnect={() => connect.mutate()} />
        ) : confirming ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">Disconnect Notion from this workspace? Pages already created stay in Notion. To remove Synapsed's access completely, also remove it under My connections in your Notion settings.</p>
            <div className="flex gap-2">
              <Button variant="secondary" loading={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onSuccess: () => { setConfirming(false); toast.success('Notion disconnected.') }, onError: (e) => fail(e, 'It could not be disconnected.') })}>Yes, disconnect</Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>Keep it</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>Change page</Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>Disconnect</Button>
          </div>
        ))}
      </div>
    )
  }

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Notion</h2>
        {notion?.available && notion.status === 'connected' && <Chip tone="positive">Connected</Chip>}
        {notion?.available && notion.status === 'reconnect' && <Chip tone="warning">Needs reconnecting</Chip>}
      </div>
      {body}
    </Card>
  )
}
