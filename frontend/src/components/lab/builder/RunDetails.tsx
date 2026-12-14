import { useState } from 'react'
import { StatusChip } from './NodeResult'
import { allSteps, clip, groupSteps, useNodeRuns, useRunDetail, type AuditStep, type StepGroup } from '@/lib/runAudit'

function Block({ title, text }: { title: string; text: string }) {
  const [all, setAll] = useState(false)
  const view = all ? { text, cut: false } : clip(text)
  return (
    <div>
      <p className="text-[11px] font-medium text-muted">{title}</p>
      <pre className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-inner bg-card p-2 text-[11px] text-ink">{view.text}{view.cut ? ' …' : ''}</pre>
      {(view.cut || all) && (
        <button type="button" onClick={() => setAll(!all)} className="mt-0.5 text-[11px] font-medium text-accent">{all ? 'Show less' : 'Show all'}</button>
      )}
    </div>
  )
}

function StepBody({ step }: { step: AuditStep }) {
  const facts = [step.model, step.tokens ? `${step.tokens.toLocaleString()} tokens` : null, step.time].filter(Boolean)
  return (
    <>
      <p className="mt-1 text-[11px] text-muted">{facts.length ? facts.join(' · ') : 'No model was used in this step.'}</p>
      <div className="mt-2 space-y-2">
        {step.prompt && <Block title="Prompt" text={step.prompt} />}
        {step.input && <Block title="Input" text={step.input} />}
        {step.output && <Block title="Output" text={step.output} />}
      </div>
    </>
  )
}

const rowStyle = (nested: boolean) => `rounded-inner p-2.5 ${nested ? 'border border-line bg-card' : 'bg-inner'}`

function Row({ title, count, error, nested, children }: { title: string; count?: number; error: boolean; nested: boolean; children: React.ReactNode }) {
  return (
    <li className={rowStyle(nested)}>
      <details>
        <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs text-ink">
          <span className="font-medium">{title}{count ? <span className="font-normal text-muted"> ({count})</span> : null}</span>
          <StatusChip status={error ? 'error' : 'done'} />
        </summary>
        {children}
      </details>
    </li>
  )
}

/**
 * One stage of the run. A stage stored once is one step; a repeated stage (one event per model call) opens to its
 * numbered steps; a stage that ran others inside it (grouping, with its close calls) lists them beneath its own step.
 */
function Group({ group, nested = false }: { group: StepGroup; nested?: boolean }) {
  const steps = allSteps(group)
  const error = steps.some((s) => s.status === 'error')
  const n = group.steps.length
  if (n === 1 && !group.inner.length) {
    return <Row title={group.label} error={error} nested={nested}><StepBody step={group.steps[0]} /></Row>
  }
  const calls = steps.filter((s) => s.model).length
  const tokens = steps.reduce((t, s) => t + (s.tokens ?? 0), 0)
  return (
    <Row title={group.label} count={n > 1 ? n : undefined} error={error} nested={nested}>
      {n === 1 ? <StepBody step={group.steps[0]} /> : (
        <p className="mt-1 text-[11px] text-muted">{calls === 1 ? '1 model call' : `${calls} model calls`} · {tokens.toLocaleString()} tokens</p>
      )}
      {n > 1 && (
        <ol className="mt-2 space-y-1.5">
          {group.steps.map((s, i) => <Row key={i} title={`${i + 1} of ${n}`} error={s.status === 'error'} nested><StepBody step={s} /></Row>)}
        </ol>
      )}
      {group.inner.length > 0 && (
        <ol className="mt-2 space-y-1.5">{group.inner.map((g, i) => <Group key={`${g.node}-${i}`} group={g} nested />)}</ol>
      )}
    </Row>
  )
}

/** What each step of an earlier analysis did: the model, tokens, time, and the prompt, input and output behind it. */
export function RunDetails({ campaignId, workflowId, nodeId }: { campaignId: string; workflowId: string | null; nodeId: string }) {
  const runs = useNodeRuns(campaignId, workflowId, nodeId)
  const [picked, setPicked] = useState<string | null>(null)
  const runId = picked ?? runs.data?.[0]?.run_id ?? null
  const detail = useRunDetail(runId)
  if (!workflowId || runs.isLoading || !runs.data?.length) return null
  const groups = detail.data ? groupSteps(detail.data.events) : []
  return (
    <section aria-label="Run details" className="space-y-2 rounded-inner border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-ink">Run details</h3>
        {detail.data && <span className="text-[11px] text-muted">{detail.data.tokens.toLocaleString()} tokens in all</span>}
      </div>
      {runs.data.length > 1 && (
        <label className="block text-xs text-muted">
          <span className="sr-only">Earlier run</span>
          <select value={runId ?? ''} onChange={(e) => setPicked(e.target.value)} className="w-full rounded-inner border border-line bg-card px-2 py-1 text-xs text-ink">
            {runs.data.map((r, i) => <option key={r.run_id} value={r.run_id}>{i === 0 ? 'Latest: ' : ''}{new Date(r.started_at).toLocaleString()} ({r.status})</option>)}
          </select>
        </label>
      )}
      {detail.isLoading && <p className="text-xs text-muted">Loading…</p>}
      {detail.isError && <p role="alert" className="text-xs text-negative">{detail.error.message}</p>}
      {detail.data && groups.length === 0 && <p className="text-xs text-muted">This run stored no step details.</p>}
      <ol className="space-y-1.5">{groups.map((g, i) => <Group key={`${g.node}-${i}`} group={g} />)}</ol>
    </section>
  )
}
