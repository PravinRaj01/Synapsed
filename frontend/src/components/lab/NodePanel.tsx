import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useState } from 'react'
import { Chip } from '@/components/ui/Chip'
import { formatDuration, KIND_LABEL, preview, STATUS_LABEL, tokensText, type PipelineNode, type StepEvent, type StepState } from '@/lib/lab'

/** What a stored event carries beyond what the live trace shows. */
export type DetailEvent = StepEvent & { prompt?: string | null; input?: unknown; output?: unknown; created_at?: string }

function Value({ label, value }: { label: string; value: unknown }) {
  const [all, setAll] = useState(false)
  const { text, truncated } = preview(value, all ? Infinity : 600)
  if (!text) return null
  return (
    <details className="mt-2 rounded-inner bg-inner px-3 py-2">
      <summary className="cursor-pointer text-xs font-medium text-ink">{label}</summary>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs text-ink">{text}</pre>
      {truncated && !all && <button type="button" onClick={() => setAll(true)} className="mt-1 text-xs text-accent hover:underline">Show all</button>}
    </details>
  )
}

const TONE = { running: 'accent', done: 'positive', error: 'negative' } as const

/** One step opened: what it does, and for the chosen run every event it produced with the model, cost, prompt and data. */
export function NodePanel({ step, state, events, hasRun, onClose }: { step: PipelineNode | null; state: StepState | null; events: DetailEvent[]; hasRun: boolean; onClose: () => void }) {
  return (
    <Dialog.Root open={!!step} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] w-full flex-col rounded-t-card border border-line bg-card shadow-lift outline-none lg:inset-y-0 lg:right-0 lg:left-auto lg:max-h-none lg:max-w-xl lg:rounded-none lg:border-y-0 lg:border-r-0">
          {step && (
            <>
              <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
                <div className="min-w-0">
                  <Dialog.Title className="text-base font-semibold text-ink">{step.label}</Dialog.Title>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Chip>{KIND_LABEL[step.kind] ?? step.kind}</Chip>
                    {step.virtual && <span>Runs inside clustering</span>}
                    {state && state.status !== 'idle' && <Chip tone={TONE[state.status]}>{STATUS_LABEL[state.status]}</Chip>}
                  </p>
                </div>
                <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
                  <X className="size-4" aria-hidden />
                </Dialog.Close>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
                <p className="text-sm text-ink">{step.description}</p>
                <section aria-label="In this run">
                  <h3 className="text-sm font-semibold text-ink">In this run</h3>
                  {!hasRun ? (
                    <p className="mt-1 text-sm text-muted">No run is selected. Run the analysis or pick a run to see what this step did.</p>
                  ) : events.length === 0 ? (
                    <p className="mt-1 text-sm text-muted">This step did not run in the selected run, or has not been reached yet.</p>
                  ) : (
                    <>
                      {state && <p className="mt-1 text-xs text-muted">{events.length} {events.length === 1 ? 'event' : 'events'} · {tokensText(state.tokens)} · {formatDuration(state.latencyMs)}</p>}
                      <ul className="mt-3 space-y-3">
                        {events.map((e, i) => (
                          <li key={i} className="rounded-inner border border-line p-3">
                            <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                              <Chip tone={TONE[e.status]}>{STATUS_LABEL[e.status]}</Chip>
                              {e.model_used && <span>{e.model_used}</span>}
                              {!!e.tokens && <span>{tokensText(e.tokens)}</span>}
                              {!!e.latency_ms && <span>{formatDuration(e.latency_ms)}</span>}
                              {e.created_at && <span>{new Date(e.created_at).toLocaleTimeString()}</span>}
                            </p>
                            <Value label="Prompt" value={e.prompt} />
                            <Value label="Input" value={e.input} />
                            <Value label="Output" value={e.output} />
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
