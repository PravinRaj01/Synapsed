import { BookOpenCheck, Check, Loader2, Play, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { AddSources } from '@/components/vault/AddSources'
import { AnalysisPanel } from '@/components/vault/AnalysisPanel'
import { CollectionsRail } from '@/components/vault/CollectionsRail'
import { SupportedSources } from '@/components/vault/SupportedSources'
import { SourcesTable } from '@/components/vault/SourcesTable'
import { SourceViewer } from '@/components/vault/SourceViewer'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { NextSteps } from '@/components/ui/NextSteps'
import { Card } from '@/components/ui/Card'
import { inputClass } from '@/components/ui/Field'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { useCampaigns } from '@/lib/campaigns'
import { useAnalysisRun } from '@/lib/useAnalysisRun'
import { sourceActions, useApprove, useBulkSegment, useBulkSources, useReject, useRestore, useSegments, useSources } from '@/lib/vault'
import { useCanContribute, useCanManage } from '@/lib/workspaces'
import { awaitingAnalysis, canDelete, channelCounts, countByStatus, filterSources, NO_FILTER, type SourceFilter } from '@/lib/vaultLogic'
import { useCampaign } from '@/stores/campaign'
import { ListCardSkeleton, Loading } from '@/components/ui/Skeleton'
import { ReembedNotice } from '@/components/settings/ReembedProgress'

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`
}

/** A bulk action under way: what it does to each source, why it takes a moment, and how far it has got. */
type Job = { verb: string; note: string; ids: string[]; done: number }

const JOBS = {
  approve: { verb: 'Approving', note: 'Each source is indexed for search as it is approved, which takes a few seconds.' },
  reject: { verb: 'Rejecting', note: 'Rejected sources are left out of analysis.' },
  restore: { verb: 'Putting back', note: 'They go back to To review.' },
  remove: { verb: 'Deleting', note: 'Each source and its uploaded file are removed.' },
  reanalyse: { verb: 'Clearing', note: 'The old pain points are removed first; the analysis starts when this finishes.' },
} as const

export default function Vault() {
  const campaigns = useCampaigns()
  const { campaignId } = useCampaign()
  const campaign = campaigns.data?.find((c) => c.id === campaignId) ?? campaigns.data?.[0]
  const sources = useSources(campaign?.id)
  const segments = useSegments(campaign?.id)
  const canContribute = useCanContribute() // add, approve, reject, analyse: an owner, PM or researcher
  const canManage = useCanManage() // analyse a source again
  const approve = useApprove()
  const reject = useReject()
  const restore = useRestore()
  const bulkSegment = useBulkSegment(campaign?.id ?? '')
  const forEachSource = useBulkSources()
  const run = useAnalysisRun(campaign?.id ?? '')
  const [confirmAgain, setConfirmAgain] = useState(false)
  const [toDelete, setToDelete] = useState<string[] | null>(null) // sources waiting for "are you sure?"

  const [filter, setFilter] = useState<SourceFilter>(NO_FILTER)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null) // while set, selection and row actions wait

  const all = useMemo(() => sources.data ?? [], [sources.data])
  const counts = countByStatus(all)
  const visible = useMemo(() => filterSources(all, filter), [all, filter])
  const collections = useMemo(() => channelCounts(all), [all])
  const chosen = visible.filter((s) => selected.has(s.id))
  const chosenStaged = chosen.filter((s) => s.status === 'staged')
  const chosenToRead = chosen.filter((s) => s.status === 'approved' && !s.analyzed_at)
  const chosenAnalysed = chosen.filter((s) => s.status === 'approved' && s.analyzed_at)
  const chosenRejected = chosen.filter((s) => s.status === 'rejected')
  const chosenDeletable = chosen.filter(canDelete)

  const markBusy = (id: string, on: boolean) =>
    setBusy((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  async function single(id: string, run: () => Promise<unknown>, done: string) {
    markBusy(id, true)
    try {
      await run()
      toast.success(done)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      markBusy(id, false)
    }
  }

  /** Run one action over many sources, one after another, showing which one is being worked on and how far it has got. */
  async function runJob(kind: keyof typeof JOBS, ids: string[]) {
    setJob({ ...JOBS[kind], ids, done: 0 })
    try {
      return await forEachSource(ids, sourceActions[kind], (done) => setJob((j) => (j ? { ...j, done } : j)))
    } finally {
      setJob(null)
    }
  }

  async function bulk(verb: 'Approve' | 'Reject') {
    const ids = chosenStaged.map((s) => s.id)
    const result = await runJob(verb === 'Approve' ? 'approve' : 'reject', ids)
    setSelected(new Set())
    if (result.done.length) toast.success(`${verb === 'Approve' ? 'Approved' : 'Rejected'} ${plural(result.done.length, 'source')}.`)
    if (result.failed.length) toast.error(result.stoppedEarly ? `${result.failed[0].message} ${plural(result.failed.length, 'source was', 'sources were')} not done.` : `${plural(result.failed.length, 'source')} could not be ${verb === 'Approve' ? 'approved' : 'rejected'}: ${result.failed[0].message}`)
  }

  async function restoreChosen() {
    const result = await runJob('restore', chosenRejected.map((s) => s.id))
    setSelected(new Set())
    if (result.done.length) toast.success(`${plural(result.done.length, 'source')} back in To review.`)
    if (result.failed.length) toast.error(`${plural(result.failed.length, 'source')} could not be put back: ${result.failed[0].message}`)
  }

  async function deleteConfirmed() {
    const ids = toDelete ?? []
    setToDelete(null)
    const result = await runJob('remove', ids)
    setSelected((prev) => new Set([...prev].filter((id) => !result.done.includes(id))))
    if (openId && result.done.includes(openId)) setOpenId(null)
    if (result.done.length) toast.success(`Deleted ${plural(result.done.length, 'source')}.`)
    if (result.failed.length) toast.error(`${plural(result.failed.length, 'source')} could not be deleted: ${result.failed[0].message}`)
  }

  /** Read these sources now: only them, however many other sources are waiting. */
  function analyse(ids: string[]) {
    void run.start({ total: ids.length, resourceIds: ids })
    window.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  async function analyseChosenAgain() {
    const ids = chosenAnalysed.map((s) => s.id)
    setConfirmAgain(false)
    const result = await runJob('reanalyse', ids)
    setSelected(new Set())
    if (result.failed.length) toast.error(`${plural(result.failed.length, 'source')} could not be cleared: ${result.failed[0].message}`)
    if (result.done.length) analyse(result.done.map(String))
  }

  async function setSegment(segmentId: string) {
    try {
      const r = await bulkSegment.mutateAsync({ ids: chosen.map((s) => s.id), segmentId: segmentId === 'none' ? null : segmentId })
      toast.success(`Segment set on ${plural(r.updated, 'source')}${r.rescored ? '. Impact scores were recalculated.' : '.'}`)
      setSelected(new Set())
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The segment could not be set.')
    }
  }

  const header = <PageHeader eyebrow="Knowledge Vault" title="Sources" subtitle="Upload, review and approve the sources your analysis is built on. The pain points found in them are under Roadmap." actions={campaign && canContribute && <AddSources campaignId={campaign.id} segments={segments.data ?? []} />} />

  if (campaigns.isLoading) return <>{header}<Loading label="Loading"><ListCardSkeleton /></Loading></>
  if (campaigns.isError) {
    return (
      <>
        {header}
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
        <Card className="py-14 text-center text-sm text-muted">Create a campaign first, then add sources to it.</Card>
      </>
    )
  }

  const waiting = awaitingAnalysis(all).length
  const jobPercent = job ? Math.round((job.done / job.ids.length) * 100) : 0
  const working = job && job.done < job.ids.length ? { current: job.ids[job.done], queued: new Set(job.ids.slice(job.done + 1)), verb: job.verb } : null

  return (
    <>
      {header}
      <div className="space-y-4">
        <ReembedNotice workspaceId={campaign.workspace_id} />
        {counts.approved > 0 && canContribute && <AnalysisPanel run={run} waiting={waiting} locked={!!job} />}

        {sources.isLoading ? (
          <Loading label="Loading sources"><ListCardSkeleton rows={6} /></Loading>
        ) : sources.isError ? (
          <Card className="py-14 text-center">
            <p role="alert" className="text-sm text-negative">{sources.error.message}</p>
            <Button className="mt-4" onClick={() => sources.refetch()}>Try again</Button>
          </Card>
        ) : all.length === 0 ? (
          <div className="space-y-4">
            <NextSteps current={0} icon={<BookOpenCheck className="size-6" aria-hidden />} title="No sources yet" actions={canContribute ? <AddSources campaignId={campaign.id} segments={segments.data ?? []} /> : undefined}>
              Add interviews, tickets or surveys. Personal details are hidden first, and nothing is used until you approve it.
            </NextSteps>
            <SupportedSources />
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start">
          <CollectionsRail total={all.length} counts={collections} value={filter.channel} onChange={(channel) => setFilter({ ...filter, channel })} />
          <Card className="p-0">
            <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
              <div className="relative min-w-48 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <input aria-label="Search sources" placeholder="Search sources" value={filter.query} onChange={(e) => setFilter({ ...filter, query: e.target.value })} className={`${inputClass} pl-10`} />
              </div>
              <SegmentedControl<SourceFilter['status']>
                label="Filter by status"
                value={filter.status}
                onChange={(status) => setFilter({ ...filter, status })}
                options={[{ value: 'all', label: `All ${counts.all}` }, { value: 'staged', label: `To review ${counts.staged}` }, { value: 'approved', label: `Approved ${counts.approved}` }, { value: 'rejected', label: `Rejected ${counts.rejected}` }]}
              />
            </div>

            {job ? (
              <div className="border-b border-line bg-accent-tint px-4 py-3 text-sm" role="region" aria-label="Bulk actions">
                <div className="flex items-center gap-2">
                  <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
                  <span role="status" className="font-medium text-ink">{job.verb} {Math.min(job.done + 1, job.ids.length)} of {plural(job.ids.length, 'source')}…</span>
                  <span className="ml-auto text-xs font-medium text-ink">{jobPercent}%</span>
                </div>
                <div role="progressbar" aria-label={`${job.verb} sources`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={jobPercent} className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${jobPercent}%` }} />
                </div>
                <p className="mt-2 text-xs text-muted">{job.note} The list updates as each one finishes; selection waits until then.</p>
              </div>
            ) : canContribute && chosen.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent-tint px-4 py-3 text-sm" role="region" aria-label="Bulk actions">
                <span className="font-medium text-ink">{chosen.length} selected</span>
                {chosenStaged.length > 0 && (
                  <>
                    <Button size="sm" onClick={() => bulk('Approve')}><Check className="size-3.5" aria-hidden /> Approve {chosenStaged.length}</Button>
                    <Button size="sm" variant="secondary" onClick={() => bulk('Reject')}><X className="size-3.5" aria-hidden /> Reject {chosenStaged.length}</Button>
                  </>
                )}
                {chosenRejected.length > 0 && (
                  <Button size="sm" variant="secondary" onClick={restoreChosen}><RotateCcw className="size-3.5" aria-hidden /> Put {chosenRejected.length} back for review</Button>
                )}
                {chosenToRead.length > 0 && (
                  <Button size="sm" disabled={run.running} title={run.running ? 'An analysis is already running' : undefined} onClick={() => { analyse(chosenToRead.map((s) => s.id)); setSelected(new Set()) }}>
                    <Play className="size-3.5" aria-hidden /> Analyse {chosenToRead.length}
                  </Button>
                )}
                {canManage && chosenAnalysed.length > 0 && (
                  <Button size="sm" variant="secondary" disabled={run.running} title={run.running ? 'An analysis is already running' : undefined} onClick={() => setConfirmAgain(true)}>
                    <RotateCcw className="size-3.5" aria-hidden /> Analyse {chosenAnalysed.length} again
                  </Button>
                )}
                {chosenDeletable.length > 0 && (
                  <Button size="sm" variant="secondary" className="text-negative" disabled={run.running} title={run.running ? 'An analysis is running' : 'Only sources that have not been analysed can be deleted'} onClick={() => setToDelete(chosenDeletable.map((s) => s.id))}>
                    <Trash2 className="size-3.5" aria-hidden /> Delete {chosenDeletable.length}
                  </Button>
                )}
                <select aria-label="Set segment for selected" className="h-8 rounded-full border border-line bg-card px-3 text-xs" value="" disabled={bulkSegment.isPending} onChange={(e) => e.target.value && setSegment(e.target.value)}>
                  <option value="">Set segment…</option>
                  <option value="none">No segment</option>
                  {(segments.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-xs text-muted hover:text-ink">Clear</button>
              </div>
            )}

            {visible.length === 0 ? (
              <p className="px-6 py-12 text-center text-sm text-muted">No sources match.{' '}
                <button type="button" className="font-medium text-accent hover:underline" onClick={() => setFilter(NO_FILTER)}>Clear filters</button>
              </p>
            ) : (
              <div className="px-4 pb-2">
                <SourcesTable
                  readOnly={!canContribute}
                  sources={visible}
                  selected={selected}
                  busy={busy}
                  working={working}
                  locked={!!job}
                  onSelect={setSelected}
                  onOpen={setOpenId}
                  onApprove={(id) => single(id, () => approve.mutateAsync(id), 'Approved and ready to analyse.')}
                  onReject={(id) => single(id, () => reject.mutateAsync(id), 'Rejected.')}
                  onRestore={(id) => single(id, () => restore.mutateAsync(id), 'Back in To review.')}
                  onDelete={(id) => setToDelete([id])}
                />
              </div>
            )}
          </Card>
          </div>
        )}
      </div>
      <ConfirmDialog open={confirmAgain} onOpenChange={setConfirmAgain} title={`Analyse ${plural(chosenAnalysed.length, 'source')} again?`} confirmLabel="Remove and analyse again" onConfirm={analyseChosenAgain}>
        This removes the pain points found in {chosenAnalysed.length === 1 ? 'this source' : 'these sources'} and reads {chosenAnalysed.length === 1 ? 'it' : 'them'} again. It uses AI model time.
      </ConfirmDialog>
      <ConfirmDialog open={toDelete !== null} onOpenChange={(open) => !open && setToDelete(null)} tone="danger" title={toDelete?.length === 1 ? `Delete ${all.find((s) => s.id === toDelete[0])?.title ?? 'this source'}?` : `Delete ${plural(toDelete?.length ?? 0, 'source')}?`} confirmLabel={toDelete?.length === 1 ? 'Delete source' : `Delete ${plural(toDelete?.length ?? 0, 'source')}`} onConfirm={deleteConfirmed}>
        {toDelete?.length === 1 ? 'The source and its uploaded file are removed for good.' : 'These sources and their uploaded files are removed for good.'} Nothing has been analysed from {toDelete?.length === 1 ? 'it' : 'them'}, so no pain points change. You can upload the same file again afterwards.
      </ConfirmDialog>
      <SourceViewer id={openId} listed={all.find((x) => x.id === openId)} segments={segments.data ?? []} busyRunning={run.running} locked={!!job} onAnalyse={(id) => analyse([id])} onDelete={(id) => setToDelete([id])} onClose={() => setOpenId(null)} />
    </>
  )
}
