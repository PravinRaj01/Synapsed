import { useQueryClient } from '@tanstack/react-query'
import { Download, FlaskConical } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { FadeIn, Loading, Skeleton } from '@/components/ui/Skeleton'
import { runAnalysis } from '@/lib/analysis'
import { downloadText } from '@/lib/download'
import { isLive, nodeStates, replayFrames, runLabel, useRunDetail, useRuns, usePipeline, type RunEvent, type StepEvent } from '@/lib/lab'
import { useReplay } from '@/lib/useReplay'
import { useOverview } from '@/lib/workspaces'
import { useWide } from '@/lib/useWide'
import { NodePanel, type DetailEvent } from './NodePanel'
import { Replay } from './Replay'
import { StepList } from './StepList'

const PipelineCanvas = lazy(() => import('./PipelineCanvas')) // React Flow is only fetched when the canvas is shown

type View = 'canvas' | 'steps'

/** The Pipeline tab: the real graph, a run replayed or followed live on it, and a panel for each step. */
export default function PipelineTab({ campaignId }: { campaignId: string }) {
  const queryClient = useQueryClient()
  const pipeline = usePipeline()
  const runs = useRuns(campaignId)
  const overview = useOverview(campaignId)
  const wide = useWide()
  const [params] = useSearchParams()
  const [picked, setPicked] = useState<string | null>(params.get('run')) // a workflow node links here to replay one of its runs
  const [viewChoice, setViewChoice] = useState<View | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [live, setLive] = useState<StepEvent[] | null>(null)
  const abort = useRef<AbortController | null>(null)

  const view = viewChoice ?? (wide ? 'canvas' : 'steps')
  const runId = picked ?? runs.data?.[0]?.run_id ?? null
  const detail = useRunDetail(runId)
  const ids = useMemo(() => pipeline.data?.nodes.map((n) => n.id) ?? [], [pipeline.data])
  const labels = useMemo(() => Object.fromEntries((pipeline.data?.nodes ?? []).map((n) => [n.id, n.label])), [pipeline.data])
  const frames = useMemo(() => replayFrames<RunEvent>(detail.data?.events ?? [], ids), [detail.data, ids])
  const replay = useReplay(frames.length, runId)

  // memoised: a new array every render would hand the canvas fresh nodes each time and make it measure them again
  const shown = useMemo<StepEvent[]>(() => live ?? frames.slice(0, replay.step), [live, frames, replay.step])
  const states = useMemo(() => nodeStates(shown, ids), [shown, ids])
  const current = (live ? live[live.length - 1] : frames[replay.step - 1])?.node ?? null
  const waiting = overview.data?.resources.waiting_for_analysis ?? 0
  const inProgress = !!live || !!runs.data?.some((r) => isLive(r.status))
  const onOpen = useCallback((id: string) => setOpen(id), [])

  useEffect(() => () => abort.current?.abort(), [])

  async function start() {
    const controller = new AbortController()
    abort.current = controller
    setLive([])
    try {
      const outcome = await runAnalysis(campaignId, { onTrace: (e) => setLive((events) => [...(events ?? []), e as StepEvent]) }, controller.signal)
      toast.success(outcome.summary.analysed > 0 ? `Analysed ${outcome.summary.analysed} ${outcome.summary.analysed === 1 ? 'source' : 'sources'}.` : 'The analysis finished.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The analysis could not be run.')
    } finally {
      setLive(null)
      setPicked(null) // show the run that just ended
      void queryClient.invalidateQueries({ queryKey: ['runs'] })
      void queryClient.invalidateQueries({ queryKey: ['run'] })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
    }
  }

  if (pipeline.isLoading || runs.isLoading) {
    return <Loading label="Loading the pipeline"><Skeleton className="h-[26rem] w-full rounded-card" /></Loading>
  }
  if (pipeline.isError || runs.isError || !pipeline.data) {
    const failed = pipeline.isError ? pipeline : runs
    return (
      <Card className="py-12 text-center">
        <p role="alert" className="text-sm text-negative">{failed.error?.message ?? 'The pipeline could not be loaded.'}</p>
        <Button className="mt-3" size="sm" onClick={() => failed.refetch()}>Try again</Button>
      </Card>
    )
  }

  const step = pipeline.data.nodes.find((n) => n.id === open) ?? null
  const forStep: DetailEvent[] = live ? live.filter((e) => e.node === open) : ((detail.data?.events ?? []).filter((e) => e.node === open) as DetailEvent[])
  const none = (runs.data ?? []).length === 0 && !live

  return (
    <FadeIn className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <label htmlFor="lab-run" className="mb-1 block text-xs font-medium text-muted">Run</label>
          <select id="lab-run" disabled={none || !!live} value={runId ?? ''} onChange={(e) => setPicked(e.target.value)} className="h-10 max-w-full rounded-full border border-line bg-inner px-3 text-sm text-ink outline-none focus:border-accent">
            {none && <option value="">No runs yet</option>}
            {(runs.data ?? []).map((r, i) => <option key={r.run_id} value={r.run_id}>{i === 0 ? 'Latest: ' : ''}{runLabel(r)}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<View> label="Pipeline view" value={view} onChange={setViewChoice} options={[{ value: 'canvas', label: 'Canvas' }, { value: 'steps', label: 'Steps' }]} />
          <Button variant="secondary" onClick={() => downloadText('synapsed-pipeline.mmd', pipeline.data.mermaid, 'text/vnd.mermaid')}><Download className="size-4" aria-hidden /> Diagram</Button>
          <Button loading={!!live} disabled={waiting === 0 || inProgress} onClick={start}><FlaskConical className="size-4" aria-hidden /> Run analysis</Button>
        </div>
      </div>
      <p className="text-xs text-muted">
        {live ? 'Running now: each step lights up as it works.'
          : inProgress ? 'A run is in progress; this page follows it.'
          : waiting === 0 ? 'No approved sources are waiting, so there is nothing to run. Approve sources in the Knowledge Vault first.'
          : `${waiting} approved ${waiting === 1 ? 'source is' : 'sources are'} waiting to be analysed.`}
      </p>

      {none && !overview.isLoading && (
        <Card className="text-sm text-muted">No analysis has been run for this campaign yet, so every step shows as not run. The picture below is the real pipeline.</Card>
      )}

      {view === 'canvas' ? (
        <Suspense fallback={<Loading label="Loading the canvas"><Skeleton className="h-[26rem] w-full rounded-card" /></Loading>}>
          <PipelineCanvas pipeline={pipeline.data} states={states} current={current} onOpen={onOpen} />
        </Suspense>
      ) : (
        <StepList pipeline={pipeline.data} states={states} onOpen={onOpen} />
      )}

      {!live && runId && (detail.data ? <Replay frames={frames} labels={labels} replay={replay} /> : detail.isLoading ? <p role="status" className="text-xs text-muted">Loading the run…</p> : null)}
      {detail.isError && <p role="alert" className="text-sm text-negative">{detail.error.message}</p>}

      <NodePanel step={step} state={step ? (states.get(step.id) ?? null) : null} events={forStep} hasRun={!!live || !!runId} onClose={() => setOpen(null)} />
    </FadeIn>
  )
}
