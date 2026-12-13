import * as Dialog from '@radix-ui/react-dialog'
import { History, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { inputClass } from '@/components/ui/Field'
import { Loading, Skeleton } from '@/components/ui/Skeleton'
import type { Canvas, CanvasKind } from '@/lib/canvases'
import { useKeepVersion, useRestoreVersion, useVersions, type VersionSummary } from '@/lib/canvasVersions'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const KEPT = 20

/** How a version is named when it is acted on: its number, and its label when it has one. */
const versionName = (v: VersionSummary) => (v.label ? `version ${v.number}, “${v.label}”` : `version ${v.number}`)

function Row({ version, kind, canManage, onRestore }: { version: VersionSummary; kind: CanvasKind; canManage: boolean; onRestore: () => void }) {
  const unit = kind === 'dashboard' ? 'tile' : 'node'
  return (
    <li className="flex items-center gap-3 rounded-inner bg-inner px-4 py-3">
      <Chip tone="accent">v{version.number}</Chip>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{version.label || 'No label'}</p>
        <p className="text-xs text-muted">{when.format(new Date(version.created_at))} · {version.items} {version.items === 1 ? unit : `${unit}s`}</p>
      </div>
      {canManage && (
        <Button size="sm" variant="secondary" onClick={onRestore} aria-label={`Restore ${versionName(version)}`}><RotateCcw className="size-3.5" aria-hidden /> Restore</Button>
      )}
    </li>
  )
}

/**
 * The saved versions of a dashboard or workflow. Autosave keeps only the latest state, so a version is a copy kept on purpose:
 * save one before a big change, and restore it later. Restoring keeps what was there first. Everyone can look; owners and PMs change things.
 */
export function VersionsDrawer({ open, onOpenChange, canvasId, campaignId, kind, name, canManage, flush, onRestored }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  canvasId: string | null
  campaignId: string
  kind: CanvasKind
  name: string
  canManage: boolean
  flush: () => Promise<void>
  onRestored: (canvas: Canvas) => void
}) {
  const versions = useVersions(canvasId, open)
  const keep = useKeepVersion(canvasId)
  const restore = useRestoreVersion(canvasId, campaignId)
  const [label, setLabel] = useState('')
  const [restoring, setRestoring] = useState<VersionSummary | null>(null)

  const save = async () => {
    try {
      await flush() // so the version has the latest edits
      const result = await keep.mutateAsync(label.trim())
      setLabel('')
      toast.success(result.created ? `Version ${result.version.number} saved.` : `Nothing has changed since version ${result.version.number}, so no new version was added.`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The version was not saved.')
    }
  }
  const confirmRestore = async () => {
    if (!restoring) return
    try {
      await flush()
      const canvas = await restore.mutateAsync(restoring.number)
      onRestored(canvas)
      toast.success(`Back to ${versionName(restoring)}. What was here is in Versions, so you can come back to it.`)
      setRestoring(null)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The version was not restored.')
    }
  }

  return (
    <>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-black/30" />
          <Dialog.Content aria-describedby={undefined} className="anim-drawer-right fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-line bg-card shadow-lift outline-none">
            <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
              <div className="min-w-0">
                <Dialog.Title className="flex items-center gap-2 truncate text-base font-semibold text-ink"><History className="size-4 text-accent" aria-hidden /> Versions of {name}</Dialog.Title>
                <p className="mt-1 text-xs text-muted">A version is a copy you can go back to. The latest {KEPT} are kept.</p>
              </div>
              <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
                <X className="size-4" aria-hidden />
              </Dialog.Close>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {canManage && (
                <section aria-label="Save a version" className="space-y-2">
                  <label className="block text-sm font-medium text-ink" htmlFor="version-label">Label (optional)</label>
                  <input id="version-label" className={inputClass} value={label} maxLength={80} placeholder="For example: before the review" onChange={(e) => setLabel(e.target.value)} />
                  <Button onClick={() => void save()} loading={keep.isPending} disabled={!canvasId}>Save this version</Button>
                </section>
              )}
              <section aria-label="Saved versions" className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">Saved versions</h3>
                {versions.isLoading ? (
                  <Loading label="Loading versions" className="space-y-2"><Skeleton className="h-14 w-full rounded-inner" /><Skeleton className="h-14 w-full rounded-inner" /></Loading>
                ) : versions.isError ? (
                  <p role="alert" className="text-sm text-negative">{versions.error.message}</p>
                ) : versions.data?.length ? (
                  <ul className="space-y-2">
                    {versions.data.map((v) => <Row key={v.number} version={v} kind={kind} canManage={canManage} onRestore={() => setRestoring(v)} />)}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">{canManage ? 'No versions yet. Press Save this version to keep one.' : 'No versions have been saved yet.'}</p>
                )}
              </section>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmDialog
        open={!!restoring}
        onOpenChange={(o) => !o && setRestoring(null)}
        title={restoring ? `Restore ${versionName(restoring)}?` : ''}
        confirmLabel={`Restore version ${restoring?.number}`}
        pending={restore.isPending}
        onConfirm={() => void confirmRestore()}
      >
        Your current {kind} is kept first as “Before restoring v{restoring?.number}”, so you can come back to it. If it is already one of the saved versions, no copy is added.
      </ConfirmDialog>
    </>
  )
}
