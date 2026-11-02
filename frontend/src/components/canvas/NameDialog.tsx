import * as Dialog from '@radix-ui/react-dialog'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Field, inputClass } from '@/components/ui/Field'

function NameForm({ initial, confirmLabel, pending, error, onConfirm }: { initial: string; confirmLabel: string; pending: boolean; error: string | null; onConfirm: (name: string) => void }) {
  const [name, setName] = useState(initial)
  const tidy = name.split(/\s+/).filter(Boolean).join(' ')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (tidy) onConfirm(tidy)
  }
  return (
    <form onSubmit={submit} className="mt-4 space-y-4">
      <Field label="Name" hint="Up to 80 characters. Names are kept apart within a campaign." error={error ?? undefined}>
        <input className={inputClass} value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <Dialog.Close asChild>
          <Button type="button" variant="secondary">Cancel</Button>
        </Dialog.Close>
        <Button type="submit" loading={pending} disabled={!tidy}>{confirmLabel}</Button>
      </div>
    </form>
  )
}

/** Ask for a name: a new dashboard or workflow, a copy, or a rename. Enter confirms; Escape and Cancel close it. */
export function NameDialog({ open, onOpenChange, title, intro, initial, confirmLabel, pending = false, error = null, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  intro: string
  initial: string
  confirmLabel: string
  pending?: boolean
  error?: string | null
  onConfirm: (name: string) => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="anim-dialog fixed top-1/2 left-1/2 z-50 w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <Dialog.Title className="text-lg font-semibold text-ink">{title}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-muted">{intro}</Dialog.Description>
          <NameForm initial={initial} confirmLabel={confirmLabel} pending={pending} error={error} onConfirm={onConfirm} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
