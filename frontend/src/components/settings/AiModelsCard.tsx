import { CheckCircle2, Cpu, KeyRound, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { Field, inputClass } from '@/components/ui/Field'
import { SkeletonText } from '@/components/ui/Skeleton'
import {
  percentDone, useAiModels, useContinueReembed, useTestAiModels, useUseOwnModels, useUseSharedModels,
  type Check, type ConnectionTest, type ModelSettings, type ModelSettingsIn,
} from '@/lib/aiModels'
import { relativeDay } from '@/lib/dates'

const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message : fallback)

type Form = { base_url: string; api_key: string; chat_model: string; embed_model: string; vision: boolean; transcribe_model: string }
const EMPTY: Form = { base_url: '', api_key: '', chat_model: '', embed_model: '', vision: false, transcribe_model: '' }

const fromSettings = (s: ModelSettings): Form => ({
  base_url: s.base_url ?? '', api_key: '', chat_model: s.chat_model ?? '', embed_model: s.embed_model ?? '',
  vision: !!s.vision, transcribe_model: s.transcribe_model ?? '',
})
const toBody = (f: Form): ModelSettingsIn => ({
  base_url: f.base_url.trim(), api_key: f.api_key.trim() || null, chat_model: f.chat_model.trim(),
  embed_model: f.embed_model.trim(), vision: f.vision, transcribe_model: f.transcribe_model.trim() || null,
})

/** Re-reading the workspace's sources with the new model: a bar, and (for an owner) the steps that move it along. */
function Reembed({ workspaceId, settings }: { workspaceId: string; settings: ModelSettings }) {
  const step = useContinueReembed(workspaceId)
  const { mutate, isPending, isError, submittedAt } = step
  const running = settings.reembed_state === 'running'
  // The server re-embeds in steps of about 40 seconds; while this page is open, an owner's browser asks for the next one.
  // A step that errors stops the loop (the settings are fetched again and show why) until the owner continues by hand.
  // `submittedAt` changes with every step, so the next one is asked for even if no render showed the last one pending.
  useEffect(() => {
    if (running && settings.can_manage && !isPending && !isError) mutate()
  }, [running, settings.can_manage, isPending, isError, submittedAt, mutate])

  if (settings.reembed_state === 'idle') return null
  const percent = percentDone(settings)
  return (
    <div className="space-y-2 rounded-inner bg-inner p-3" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-sm font-medium text-ink">
        <RefreshCw className={running ? 'size-4 animate-spin text-accent' : 'size-4 text-negative'} aria-hidden />
        {running ? 'Re-reading your sources with the new model' : 'Re-reading stopped'}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Re-reading progress">
        <div className="h-full rounded-full bg-accent-gradient transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted">
        {(settings.reembed_done ?? 0).toLocaleString()} of {(settings.reembed_total ?? 0).toLocaleString()} passages and pain points ({percent}%).
        {' '}Chat, search and analysis come back when it finishes{settings.can_manage && running ? '; keep this page open' : ''}.
      </p>
      {settings.reembed_state === 'failed' && (
        <div className="space-y-2">
          <p role="alert" className="text-xs text-negative wrap-anywhere">{settings.reembed_error ?? 'The model did not answer.'}</p>
          {settings.can_manage && (
            <Button size="sm" variant="secondary" loading={isPending} onClick={() => mutate(undefined, { onError: (e) => fail(e, 'It could not continue.') })}>
              Continue from where it stopped
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** Which models answer for this workspace today. */
function Status({ workspaceId, settings }: { workspaceId: string; settings: ModelSettings }) {
  const shared = useUseSharedModels(workspaceId)
  const [confirming, setConfirming] = useState(false)
  const own = settings.mode === 'own'
  const rows: [string, string][] = own ? [
    ['Address', settings.base_url ?? ''],
    ['Chat model', settings.chat_model ?? ''],
    ['Embedding model', settings.embed_model ?? ''],
    ['Key', settings.key_hint ? `•••• ${settings.key_hint}` : 'Stored'],
    ['Images', settings.vision ? 'Read by the chat model' : 'Refused'],
    ['Recordings', settings.transcribe_model ? `Transcribed by ${settings.transcribe_model}` : 'Refused'],
  ] : []

  return (
    <Card>
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Models this workspace uses</h2>
        <Chip tone={own ? 'accent' : 'neutral'} className="shrink-0 whitespace-nowrap">{own ? 'Your own endpoint' : 'Shared models'}</Chip>
      </div>
      <p className="mb-4 text-sm text-muted last:mb-0">
        {own
          ? 'Chat, analysis and embeddings go to your endpoint only. If it does not answer, Synapsed says so instead of using another model.'
          : 'Synapsed’s shared models (Groq, Gemini and SEA-LION) answer for this workspace. Names, emails and phone numbers are removed before any text is sent.'}
      </p>
      {own && (
        <dl className="mb-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="text-ink wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {own && settings.tested_at && <p className="mb-4 flex items-center gap-1.5 text-xs text-muted"><ShieldCheck className="size-3.5 text-positive" aria-hidden /> Last connection test passed: {relativeDay(settings.tested_at)}.</p>}
      <Reembed workspaceId={workspaceId} settings={settings} />
      {own && settings.can_manage && settings.reembed_state !== 'running' && (confirming ? (
        <div className="mt-4 space-y-2">
          <p className="text-sm text-muted">Go back to the shared models? The stored key is deleted, your sources are re-read with the shared embedding model, and text from this workspace goes to the shared providers again.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={shared.isPending} onClick={() => shared.mutate(undefined, { onSuccess: () => { setConfirming(false); toast.success('Back on the shared models. Your sources are being re-read.') }, onError: (e) => fail(e, 'It could not be changed.') })}>
              Yes, use the shared models
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>Keep my endpoint</Button>
          </div>
        </div>
      ) : (
        <Button className="mt-4" variant="ghost" size="sm" onClick={() => setConfirming(true)}>Go back to shared models</Button>
      ))}
      {!settings.can_manage && <p className="mt-4 text-xs text-muted">Only an owner can change the models.</p>}
    </Card>
  )
}

function Results({ test }: { test: ConnectionTest }) {
  const ok = test.checks.filter((c) => c.ok).length
  return (
    <div className="space-y-2" aria-label="Connection test results">
      <p className={test.passed ? 'text-sm font-medium text-positive' : 'text-sm font-medium text-negative'}>
        {ok} of {test.checks.length} checks passed{test.passed ? '. Ready to switch.' : '. Fix what failed, then test again.'}
      </p>
      <ul className="space-y-1.5">
        {test.checks.map((c: Check) => (
          <li key={c.key} className="flex items-start gap-2 text-sm">
            {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-positive" aria-label="Passed" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-negative" aria-label="Failed" />}
            <span><span className="text-ink">{c.label}</span>{c.detail && <span className="block text-xs text-muted">{c.detail}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Fill in, test, switch: the owner's form for the workspace's own endpoint. */
function Endpoint({ workspaceId, settings }: { workspaceId: string; settings: ModelSettings }) {
  const own = settings.mode === 'own'
  const [form, setForm] = useState<Form>(() => (own ? fromSettings(settings) : EMPTY))
  const [result, setResult] = useState<{ for: string; test: ConnectionTest } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const tester = useTestAiModels(workspaceId)
  const switcher = useUseOwnModels(workspaceId)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))

  const signature = JSON.stringify(toBody(form))
  const test = result?.for === signature ? result.test : null // a test only counts for the settings it was run with
  const keepsKey = own && form.base_url.trim().replace(/\/+$/, '') === settings.base_url
  const filled = !!(form.base_url.trim() && form.chat_model.trim() && form.embed_model.trim() && (form.api_key.trim() || keepsKey))
  const step = !filled ? 1 : test?.passed ? 3 : 2
  const busy = settings.reembed_state === 'running'

  // An error here is shown by the app-wide mutation toast; the settings hooks replace that toast, so they call fail().
  const runTest = () => tester.mutate(toBody(form), { onSuccess: (t) => setResult({ for: signature, test: t }) })
  const doSwitch = () => switcher.mutate(toBody(form), {
    onSuccess: (s) => { setConfirming(false); setResult(null); set('api_key', ''); toast.success(s.reembed_state === 'running' ? 'Switched. Your sources are being re-read with your model.' : 'Switched to your endpoint.') },
    onError: (e) => fail(e, 'It could not be switched.'),
  })

  return (
    <Card>
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">{own ? 'Change your endpoint' : 'Use your own endpoint'}</h2>
        <span className="text-xs text-muted">Step {step} of 3</span>
      </div>
      <p className="mb-3 text-sm text-muted">Any OpenAI-compatible API you run or rent: fill it in, test it, then switch. The key is stored encrypted, and only its last four characters are shown again.</p>
      <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={step} aria-valuemin={1} aria-valuemax={3} aria-label={`Step ${step} of 3`}>
        <div className="h-full rounded-full bg-accent-gradient transition-[width] duration-300 ease-out" style={{ width: `${(step / 3) * 100}%` }} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Address" hint="The base URL, ending before /chat/completions.">
          <input className={inputClass} value={form.base_url} onChange={(e) => set('base_url', e.target.value)} placeholder="https://llm.example.com/v1" inputMode="url" autoComplete="off" />
        </Field>
        <Field label="API key" hint={keepsKey ? 'Leave blank to keep the saved key.' : 'Sent only to this address.'}>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input className={`${inputClass} pl-10`} type="password" value={form.api_key} onChange={(e) => set('api_key', e.target.value)} placeholder={keepsKey && settings.key_hint ? `•••• ${settings.key_hint}` : 'sk-…'} autoComplete="new-password" />
          </div>
        </Field>
        <Field label="Chat model" hint="Answers chat and runs the analysis. Needs tool calls.">
          <input className={inputClass} value={form.chat_model} onChange={(e) => set('chat_model', e.target.value)} placeholder="gpt-4o-mini" autoComplete="off" />
        </Field>
        <Field label="Embedding model" hint="Must give 768 numbers, or accept a dimensions setting.">
          <input className={inputClass} value={form.embed_model} onChange={(e) => set('embed_model', e.target.value)} placeholder="text-embedding-3-small" autoComplete="off" />
        </Field>
      </div>

      <fieldset className="mt-5 rounded-inner border border-line p-4">
        <legend className="px-1 text-sm font-medium text-ink">Images and recordings (optional)</legend>
        <p className="mb-3 text-xs text-muted">Off means those uploads are refused, never sent elsewhere.</p>
        <label className="mb-4 flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={form.vision} onChange={(e) => set('vision', e.target.checked)} />
          <span>Read images with the chat model<span className="block text-xs text-muted">PDFs without a text layer are still refused.</span></span>
        </label>
        <Field label="Transcription model" hint="Leave blank to refuse audio and video.">
          <input className={inputClass} value={form.transcribe_model} onChange={(e) => set('transcribe_model', e.target.value)} placeholder="whisper-1" autoComplete="off" />
        </Field>
      </fieldset>

      {test && <div className="mt-5"><Results test={test} /></div>}

      {confirming ? (
        <div className="mt-5 space-y-2">
          <p className="text-sm text-muted">Switching re-reads every source and pain point with your embedding model. Chat, search and analysis pause until it finishes, which can take a few minutes.</p>
          <div className="flex flex-wrap gap-2">
            <Button loading={switcher.isPending} onClick={doSwitch}>Yes, switch and re-read sources</Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>Not yet</Button>
          </div>
        </div>
      ) : (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="secondary" loading={tester.isPending} disabled={!filled || busy} onClick={runTest}>
            <Cpu className="size-4" aria-hidden /> Test connection
          </Button>
          <Button disabled={step !== 3 || busy} onClick={() => setConfirming(true)}>Switch to this endpoint</Button>
        </div>
      )}
      {busy && <p className="mt-2 text-xs text-muted">Wait for the re-reading to finish before changing the models.</p>}
    </Card>
  )
}

/** Settings → AI models: shared models or the workspace's own OpenAI-compatible endpoint (issue #306). */
export function AiModelsCard({ workspaceId }: { workspaceId: string }) {
  const models = useAiModels(workspaceId)
  if (models.isLoading) return <Card><div role="status" aria-label="Loading AI model settings"><SkeletonText lines={3} /></div></Card>
  if (models.isError || !models.data) {
    return (
      <Card>
        <p role="alert" className="text-sm text-negative">
          {models.error?.message ?? 'The AI model settings could not be loaded.'}{' '}
          <button className="underline" onClick={() => models.refetch()}>Try again</button>
        </p>
      </Card>
    )
  }
  return (
    <div className="space-y-6">
      <Status workspaceId={workspaceId} settings={models.data} />
      {models.data.can_manage && <Endpoint key={`${models.data.mode}-${models.data.base_url}`} workspaceId={workspaceId} settings={models.data} />}
    </div>
  )
}
