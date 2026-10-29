import { useState } from 'react'
import { StatusChip } from './NodeResult'
import { auditSteps, clip, useNodeRuns, useRunDetail, type AuditStep } from '@/lib/runAudit'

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

function Step({ step }: { step: AuditStep }) {
  const facts = [step.model, step.tokens != null ? `${step.tokens.toLocaleString()} tokens` : null, step.time].filter(Boolean)
  return (
    <li className="rounded-inner bg-inner p-2.5">
      <details>
        <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs text-ink">
          <span className="font-medium">{step.label}</span>
          <StatusChip status={step.status === 'error' ? 'error' : 'done'} />
        </summary>
        <p className="mt-1 text-[11px] text-muted">{facts.length ? facts.join(' · ') : 'No model was used in this step.'}</p>
        <div className="mt-2 space-y-2">
          {step.prompt && <Block title="Prompt" text={step.prompt} />}
          {step.input && <Block title="Input" text={step.input} />}
          {step.output && <Block title="Output" text={step.output} />}
        </div>
      </details>
    </li>
  )
}

/** What each step of an earlier analysis did: the model, tokens, time, and the prompt, input and output behind it. */
export function RunDetails({ campaignId, workflowId, nodeId }: { campaignId: string; workflowId: string | null; nodeId: string }) {
  const runs = useNodeRuns(campaignId, workflowId, nodeId)
  const [picked, setPicked] = useState<string | null>(null)
  const runId = picked ?? runs.data?.[0]?.run_id ?? null
  const detail = useRunDetail(runId)
  if (!workflowId || runs.isLoading || !runs.data?.length) return null
  const steps = detail.data ? auditSteps(detail.data.events) : []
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
      {detail.data && steps.length === 0 && <p className="text-xs text-muted">This run stored no step details.</p>}
      <ol className="space-y-1.5">{steps.map((s, i) => <Step key={`${s.node}-${i}`} step={s} />)}</ol>
    </section>
  )
}
