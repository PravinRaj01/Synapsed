import * as Dialog from '@radix-ui/react-dialog'
import { Check, RotateCcw, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { inputClass } from '@/components/ui/Field'
import { useApprove, useReanalyse, useReject, useRestore, useSourceDetail, useUpdateSource, type Segment } from '@/lib/vault'
import { useCanContribute, useCanManage } from '@/lib/workspaces'
import type { Focus } from '@/lib/chat'
import { canDelete, SOURCE_TYPE_LABEL, type Source } from '@/lib/vaultLogic'
import { HighlightedText } from './HighlightedText'
import { DocumentSkeleton, Loading } from '@/components/ui/Skeleton'

/** A source's text with every quote that backs a pain point highlighted in its theme's colour, plus the actions for it. */
const WAIT = 'Wait until the bulk action in the list finishes'

export function SourceViewer({ id, listed, segments, focus = null, busyRunning = false, locked = false, onAnalyse, onDelete, onClose }: { id: string | null; listed?: Source; segments: Segment[]; /** One quote to scroll to and flash, as an offset range in the source text. */ focus?: Focus | null; /** An analysis is already running, so reading again has to wait. */ busyRunning?: boolean; /** A bulk action is running in the Vault: the source can be read, its actions wait. */ locked?: boolean; /** Read this one source now (after it was cleared). */ onAnalyse?: (id: string) => void; /** Ask to delete a source nothing has been read from; the caller confirms. Without it, no Delete button. */ onDelete?: (id: string) => void; onClose: () => void }) {
  const { data: source, isLoading, isError, error } = useSourceDetail(id)
  const approve = useApprove()
  const reject = useReject()
  const restore = useRestore()
  const update = useUpdateSource()
  const canContribute = useCanContribute() // rename, set the segment, approve, reject
  const canManage = useCanManage() // read it again
  const reanalyse = useReanalyse()
  const [confirming, setConfirming] = useState(false)

  async function act(run: () => Promise<unknown>, done: string) {
    try {
      await run()
      toast.success(done)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    }
  }

  return (
    <Dialog.Root open={!!id} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-black/30" />
        <Dialog.Content className="anim-drawer-right fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-line bg-card shadow-lift outline-none">
          <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-base font-semibold text-ink">{source?.title ?? 'Source'}</Dialog.Title>
              <Dialog.Description className="text-xs text-muted">
                {source ? `${SOURCE_TYPE_LABEL[source.source_type] ?? source.source_type}${source.language ? ` · ${source.language.toUpperCase()}` : ''} · ${source.content.length.toLocaleString()} characters` : 'Loading…'}
              </Dialog.Description>
            </div>
            <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
              <X className="size-4" aria-hidden />
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {isLoading && <Loading label="Loading source"><DocumentSkeleton /></Loading>}
            {isError && <p role="alert" className="text-sm text-negative">{error.message}</p>}
            {source && (
              <>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <Chip tone={source.status === 'approved' ? 'positive' : source.status === 'staged' ? 'warning' : 'negative'}>
                    {source.status === 'staged' ? 'Awaiting approval' : source.status === 'approved' ? 'Approved' : 'Rejected'}
                  </Chip>
                  {source.analyzed_at && <Chip tone="accent">Analysed</Chip>}
                  {source.pii_redacted && <Chip>Personal details hidden</Chip>}
                </div>
                {listed && (
                  <section aria-label="Source quality" className="mb-4 rounded-inner bg-inner px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-medium text-ink">Quality {listed.quality} / 100</p>
                      <p className="text-xs text-muted">{listed.chunk_count} {listed.chunk_count === 1 ? 'passage' : 'passages'} indexed</p>
                    </div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted">
                      {listed.quality_notes.length === 0 ? <li>Nothing to flag.</li> : listed.quality_notes.map((n) => <li key={n}>{n}</li>)}
                    </ul>
                    {listed.duplicate_of && <p className="mt-2 text-xs text-warning">Possible duplicate of {listed.duplicate_title} ({Math.round((listed.similarity ?? 0) * 100)}% alike). Keep both, or reject one.</p>}
                  </section>
                )}
                {source.pii_note && <p className="mb-4 rounded-inner bg-warning-tint px-4 py-3 text-sm text-ink">{source.pii_note}</p>}
                {source.summary && <p className="mb-4 text-sm text-muted">{source.summary}</p>}

                <div className="mb-5 grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className="mb-1 block px-1 font-medium text-ink">Title</span>
                    <input
                      className={inputClass}
                      key={`${source.id}:${source.title}`}
                      defaultValue={source.title}
                      disabled={!canContribute}
                      onBlur={(e) => {
                        const next = e.target.value.trim()
                        if (next && next !== source.title) void act(() => update.mutateAsync({ id: source.id, title: next }), 'Renamed.')
                      }}
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block px-1 font-medium text-ink">Customer segment</span>
                    <select
                      className={inputClass}
                      value={source.segment_id ?? ''}
                      disabled={!canContribute}
                      onChange={(e) => act(() => update.mutateAsync({ id: source.id, segment_id: e.target.value || null }), 'Segment updated.')}
                    >
                      <option value="">Not set</option>
                      {segments.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </label>
                </div>

                {source.highlights.length > 0 && <p className="mb-2 text-xs text-muted">Highlighted passages are the quotes behind pain points found in this source.</p>}
                <HighlightedText content={source.content} highlights={source.highlights} focus={focus} />
              </>
            )}
          </div>

          {source?.status === 'approved' && source.analyzed_at && canManage && (
            <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-4">
              <p className="text-xs text-muted">Reading it again removes the pain points found in this source; the next analysis finds them afresh.</p>
              <Button variant="secondary" loading={reanalyse.isPending} disabled={busyRunning || locked} title={busyRunning ? 'An analysis is already running' : locked ? WAIT : undefined} onClick={() => setConfirming(true)}>
                <RotateCcw className="size-4" aria-hidden /> Analyse again
              </Button>
            </div>
          )}
          {source && source.status !== 'staged' && canDelete(source) && canContribute && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4">
              <p className="text-xs text-muted">
                {source.status === 'rejected' ? 'Rejected, so it is left out of analysis. Put it back to review it again, or delete it.' : 'Approved, not analysed yet. Delete it if it was added by mistake.'}
              </p>
              <div className="flex gap-2">
                {onDelete && (
                  <Button variant="secondary" className="text-negative" disabled={locked || restore.isPending || (source.status === 'approved' && busyRunning)} title={locked ? WAIT : source.status === 'approved' && busyRunning ? 'An analysis is running' : undefined} onClick={() => onDelete(source.id)}>
                    <Trash2 className="size-4" aria-hidden /> Delete
                  </Button>
                )}
                {source.status === 'rejected' && (
                  <Button loading={restore.isPending} disabled={locked} title={locked ? WAIT : undefined} onClick={() => act(() => restore.mutateAsync(source.id), 'Back in To review.')}>
                    <RotateCcw className="size-4" aria-hidden /> Put back for review
                  </Button>
                )}
              </div>
            </div>
          )}
          {source?.status === 'staged' && canContribute && (
            <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-4">
              {onDelete && (
                <Button variant="ghost" className="mr-auto text-negative" disabled={locked || approve.isPending || reject.isPending} title={locked ? WAIT : undefined} onClick={() => onDelete(source.id)}>
                  <Trash2 className="size-4" aria-hidden /> Delete
                </Button>
              )}
              <Button variant="secondary" loading={reject.isPending} disabled={locked || approve.isPending} title={locked ? WAIT : undefined} onClick={() => act(() => reject.mutateAsync(source.id).then(onClose), 'Rejected.')}>
                Reject
              </Button>
              <Button loading={approve.isPending} disabled={locked || reject.isPending} title={locked ? WAIT : undefined} onClick={() => act(() => approve.mutateAsync(source.id), 'Approved and ready to analyse.')}>
                <Check className="size-4" aria-hidden /> Approve and embed
              </Button>
            </div>
          )}
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title="Analyse this source again?"
            confirmLabel="Remove and analyse again"
            pending={reanalyse.isPending}
            onConfirm={async () => {
              if (!source) return
              try {
                await reanalyse.mutateAsync(source.id)
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Something went wrong.')
                return
              } finally {
                setConfirming(false)
              }
              onClose()
              onAnalyse?.(source.id)
            }}
          >
            This removes the pain points found in this source and reads it again. It uses AI model time.
          </ConfirmDialog>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
