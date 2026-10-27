import { Check, CloudOff, Loader2 } from 'lucide-react'
import type { CanvasConflict, SaveStatus } from '@/lib/canvases'
import { Button } from './Button'

/** Whether a canvas is saved, saving or stuck; a failed save offers another try. */
export function SaveNote({ status, problem, onRetry, readonlyText }: { status: SaveStatus; problem: string | null; onRetry: () => void; readonlyText: string }) {
  const text: Record<SaveStatus, string> = {
    saved: 'All changes saved',
    saving: 'Saving…',
    dirty: 'Unsaved changes',
    conflict: 'Not saved: someone else saved first',
    error: problem ?? 'Could not save',
    readonly: readonlyText,
  }
  const Icon = status === 'saving' ? Loader2 : status === 'saved' ? Check : status === 'error' || status === 'conflict' ? CloudOff : null
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-muted">
      {Icon && <Icon className={`size-3.5 ${status === 'saving' ? 'animate-spin' : ''} ${status === 'error' || status === 'conflict' ? 'text-negative' : ''}`} aria-hidden />}
      {text[status]}
      {status === 'error' && <button type="button" onClick={onRetry} className="text-accent hover:underline">Try again</button>}
    </p>
  )
}

/** Shown when someone else saved first: keep this version over theirs, or take theirs and lose the changes made here. */
export function ConflictBanner({ conflict, what, onKeep, onLoad }: { conflict: CanvasConflict | null; what: string; onKeep: () => void; onLoad: () => void }) {
  if (!conflict) return null
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-negative-tint px-4 py-3 text-sm text-ink">
      <span className="min-w-0 flex-1">Someone else saved this {what} since you opened it. Keep your version to save over theirs, or load theirs and lose what you changed.</span>
      <Button size="sm" variant="secondary" onClick={onLoad}>Load theirs</Button>
      <Button size="sm" onClick={onKeep}>Keep mine</Button>
    </div>
  )
}
