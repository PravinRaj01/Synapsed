import * as Dialog from '@radix-ui/react-dialog'
import { CheckCircle2, FileUp } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Field, inputClass } from '@/components/ui/Field'
import type { CanvasKind } from '@/lib/canvases'
import { EXTENSION, readCanvasFile, useImportCanvas, type FilePreview, type ImportResult } from '@/lib/canvasFiles'

const STEPS = 3
const OTHER: Record<CanvasKind, string> = { workflow: 'dashboard', dashboard: 'workflow' }
const WHERE: Record<CanvasKind, string> = { workflow: 'the workflow builder', dashboard: 'the Insights Studio' } // where a file of this kind is imported

function Body({ kind, campaignId, onImported, onClose }: { kind: CanvasKind; campaignId: string; onImported: (id: string) => void; onClose: () => void }) {
  const [preview, setPreview] = useState<FilePreview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [result, setResult] = useState<ImportResult | null>(null)
  const importing = useImportCanvas(campaignId)
  const step = result ? 3 : preview ? 2 : 1

  const choose = async (file: File | undefined) => {
    if (!file) return
    setProblem(null)
    try {
      const read = await readCanvasFile(file)
      if (read.kind !== kind) throw new Error(`That file holds a ${read.kind}. Import it from ${WHERE[read.kind]} instead.`)
      setPreview(read)
      setName(read.name)
    } catch (e) {
      setPreview(null)
      setProblem(e instanceof Error ? e.message : 'The file could not be read.')
    }
  }
  const run = async () => {
    if (!preview) return
    setProblem(null)
    try {
      setResult(await importing.mutateAsync({ file: preview.file, name: name.trim(), fileName: preview.fileName }))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The import failed.')
    }
  }

  return (
    <>
      <div className="mt-3" aria-label={`Step ${step} of ${STEPS}`}>
        <p className="text-xs font-medium text-muted">Step {step} of {STEPS}: {step === 1 ? 'Choose the file' : step === 2 ? 'Check it and name it' : 'Done'}</p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-inner" role="progressbar" aria-valuemin={0} aria-valuemax={STEPS} aria-valuenow={step}>
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(step / STEPS) * 100}%` }} />
        </div>
      </div>

      {step === 1 && (
        <div className="mt-4 space-y-3">
          <Field label={`A ${EXTENSION[kind]} file`} error={problem ?? undefined}>
            <input type="file" accept={EXTENSION[kind]} onChange={(e) => void choose(e.target.files?.[0])} className="block w-full text-sm text-ink file:mr-3 file:h-9 file:rounded-full file:border-0 file:bg-inner file:px-4 file:text-sm file:font-medium file:text-ink" />
          </Field>
          <p className="px-1 text-xs text-muted">Themes, segments and sources in the file are matched by name to this campaign. Anything that is not found is left out, and you are told which.</p>
        </div>
      )}

      {step === 2 && preview && (
        <div className="mt-4 space-y-4">
          <p className="rounded-inner bg-inner px-4 py-3 text-sm text-ink">
            <span className="font-medium">{preview.fileName}</span> holds a {preview.kind} with {preview.items} {preview.kind === 'dashboard' ? 'tile' : 'node'}{preview.items === 1 ? '' : 's'}.
          </p>
          <Field label="Name it" hint="It is added as a new tab. Nothing you already have is changed." error={problem ?? undefined}>
            <input className={inputClass} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => { setPreview(null); setProblem(null) }}>Choose another file</Button>
            <Button onClick={() => void run()} loading={importing.isPending} disabled={!name.trim()}>Import as a new {kind}</Button>
          </div>
        </div>
      )}

      {step === 3 && result && (
        <div className="mt-4 space-y-4">
          <p className="flex items-start gap-2 text-sm text-ink">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-positive" aria-hidden />
            <span>Added as <strong>{result.canvas.name}</strong>. {result.total === 0 ? 'It did not name any themes, segments or sources.' : `${result.matched} of ${result.total} themes, segments and sources were found in this campaign.`}</span>
          </p>
          {result.dropped.length > 0 && (
            <section aria-label="What was left out" className="rounded-inner bg-warning-tint px-4 py-3">
              <h3 className="text-sm font-semibold text-ink">Left out or changed</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-ink">{result.dropped.map((line) => <li key={line}>{line}</li>)}</ul>
            </section>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Stay here</Button>
            <Button onClick={() => { onImported(result.canvas.id); onClose() }}>Open {result.canvas.name}</Button>
          </div>
        </div>
      )}
      {step === 1 && <p className="mt-4 px-1 text-xs text-muted">Looking for a {OTHER[kind]}? Import it from {WHERE[OTHER[kind] as CanvasKind]}.</p>}
    </>
  )
}

/** Import a .synfl (workflow) or .synds (dashboard) file as a new tab: choose it, check and name it, then see what matched. */
export function ImportDialog({ open, onOpenChange, kind, campaignId, onImported }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind: CanvasKind
  campaignId: string
  onImported: (canvasId: string) => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="anim-dialog fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <Dialog.Title className="flex items-center gap-2 text-lg font-semibold text-ink"><FileUp className="size-5 text-accent" aria-hidden /> Import a {kind}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-muted">Open a file someone shared with you, or one you exported, as a new {kind} in this campaign.</Dialog.Description>
          <Body kind={kind} campaignId={campaignId} onImported={onImported} onClose={() => onOpenChange(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
