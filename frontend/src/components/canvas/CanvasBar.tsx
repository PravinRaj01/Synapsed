import * as Menu from '@radix-ui/react-dropdown-menu'
import { Copy, Download, FileUp, History, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { cn } from '@/lib/cn'
import { exportCanvas } from '@/lib/canvasFiles'
import { useDuplicateCanvas, useRenameCanvas } from '@/lib/canvasVersions'
import { useCanvases, useCreateCanvas, useDeleteCanvas, type Canvas, type CanvasKind, type DashboardDoc, type WorkflowDoc } from '@/lib/canvases'
import { useWide } from '@/lib/useWide'
import { ImportDialog } from './ImportDialog'
import { NameDialog } from './NameDialog'
import { VersionsDrawer } from './VersionsDrawer'

type Dialogs = null | 'new' | 'duplicate' | 'rename' | 'import' | 'versions' | 'delete'

const item = 'flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner'
const trigger = 'grid size-8 shrink-0 place-items-center rounded-full border border-line bg-card text-ink shadow-card hover:bg-inner disabled:opacity-50'

/**
 * The tabs of a campaign's saved dashboards or workflows, with what can be done to them: start a new one, copy, rename, keep
 * versions, export as a file, import one, delete. A campaign holds up to 20 of each, so the tabs scroll (and become a list on a
 * phone). Owners and PMs change things; everyone else can switch tabs, look at versions and export.
 */
export function CanvasBar({ kind, campaignId, activeId, activeName, canManage, blank, flush, onSwitch, onAdopt, className }: {
  kind: CanvasKind
  campaignId: string
  activeId: string | null
  activeName: string
  canManage: boolean
  /** What a new, empty one starts as. */
  blank: () => WorkflowDoc | DashboardDoc
  /** Save whatever is waiting, so a copy, rename or version has the latest edits. */
  flush: () => Promise<void>
  onSwitch: (id: string | null) => void
  /** A restored version changed the open one: show it. */
  onAdopt: (canvas: Canvas) => void
  className?: string
}) {
  const wide = useWide()
  const list = useCanvases(campaignId, kind)
  const tabs = useMemo(() => [...(list.data ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)), [list.data]) // creation order, so a tab never jumps when it is edited
  const create = useCreateCanvas(campaignId)
  const duplicate = useDuplicateCanvas(activeId, campaignId)
  const rename = useRenameCanvas(activeId, campaignId)
  const remove = useDeleteCanvas(campaignId)
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const noun = kind === 'dashboard' ? 'dashboard' : 'workflow'
  const close = (open: boolean) => { if (!open) { setDialog(null); setProblem(null) } }
  const fail = (e: unknown) => setProblem(e instanceof Error ? e.message : 'That did not work. Try again.')

  const make = (name: string) =>
    create.mutateAsync({ kind, name, doc: blank() }).then((c) => { setDialog(null); onSwitch(c.id); toast.success(`“${c.name}” is ready.`) }, fail)
  const copy = async (name: string) => {
    try {
      await flush()
      const c = await duplicate.mutateAsync(name)
      setDialog(null)
      onSwitch(c.id)
      toast.success(`Copied as “${c.name}”.`)
    } catch (e) { fail(e) }
  }
  const renameIt = async (name: string) => {
    try {
      await flush()
      const c = await rename.mutateAsync(name)
      setDialog(null)
      toast.success(`Renamed to “${c.name}”.`)
    } catch (e) { fail(e) }
  }
  const download = () => {
    if (!activeId) return
    exportCanvas(activeId, kind, activeName).then((file) => toast.success(`Saved ${file}.`), (e) => toast.error(e instanceof Error ? e.message : 'The file could not be made.'))
  }
  const deleteIt = () =>
    activeId && remove.mutateAsync(activeId).then(() => { setDialog(null); onSwitch(null); toast.success(`“${activeName}” was deleted.`) }, (e) => { setDialog(null); toast.error(e instanceof Error ? e.message : 'It could not be deleted.') })

  const initial = dialog === 'duplicate' ? `${activeName} (copy)` : dialog === 'rename' ? activeName : `New ${noun}`
  const pending = create.isPending || duplicate.isPending || rename.isPending

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)} data-testid="canvas-bar">
      {wide ? (
        <div role="tablist" aria-label={`Saved ${noun}s`} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-full bg-inner p-1">
          {list.isSuccess && tabs.length === 0 && <span role="tab" aria-selected="true" className="shrink-0 rounded-full bg-card px-4 py-1.5 text-sm font-medium text-ink shadow-card">Main</span>}
          {tabs.map((tab) => (
            <button key={tab.id} role="tab" type="button" aria-selected={tab.id === activeId} onClick={() => tab.id !== activeId && onSwitch(tab.id)}
              className={cn('max-w-52 shrink-0 truncate rounded-full px-4 py-1.5 text-sm font-medium transition-colors', tab.id === activeId ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink')}>
              {tab.name}
            </button>
          ))}
        </div>
      ) : (
        <select aria-label={`Saved ${noun}s`} value={activeId ?? ''} onChange={(e) => onSwitch(e.target.value || null)} className="h-9 min-w-0 flex-1 rounded-full border border-line bg-inner px-4 text-sm text-ink outline-none focus:border-accent">
          {list.isSuccess && tabs.length === 0 && <option value="">Main</option>}
          {tabs.map((tab) => <option key={tab.id} value={tab.id}>{tab.name}</option>)}
        </select>
      )}

      {canManage && (
        <Menu.Root>
          <Menu.Trigger className={trigger} aria-label={`Add a ${noun}`}><Plus className="size-4" aria-hidden /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" sideOffset={6} collisionPadding={12} className="anim-menu z-50 min-w-56 rounded-card border border-line bg-card p-2 shadow-lift">
              <Menu.Item onSelect={() => setDialog('new')} className={item}><Plus className="size-4 text-accent" aria-hidden /> New blank {noun}…</Menu.Item>
              <Menu.Item onSelect={() => setDialog('import')} className={item}><FileUp className="size-4 text-accent" aria-hidden /> Import a file…</Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}

      {activeId && (
        <Menu.Root>
          <Menu.Trigger className={trigger} aria-label={`About “${activeName}”`}><MoreHorizontal className="size-4" aria-hidden /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" sideOffset={6} collisionPadding={12} className="anim-menu z-50 min-w-56 rounded-card border border-line bg-card p-2 shadow-lift">
              {canManage && <Menu.Item onSelect={() => setDialog('rename')} className={item}><Pencil className="size-4" aria-hidden /> Rename…</Menu.Item>}
              {canManage && <Menu.Item onSelect={() => setDialog('duplicate')} className={item}><Copy className="size-4" aria-hidden /> Make a copy…</Menu.Item>}
              <Menu.Item onSelect={() => setDialog('versions')} className={item}><History className="size-4" aria-hidden /> Versions…</Menu.Item>
              <Menu.Item onSelect={download} className={item}><Download className="size-4" aria-hidden /> Export as a file</Menu.Item>
              {canManage && <Menu.Item onSelect={() => setDialog('delete')} className={cn(item, 'text-negative')}><Trash2 className="size-4" aria-hidden /> Delete…</Menu.Item>}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}

      <NameDialog
        open={dialog === 'new' || dialog === 'duplicate' || dialog === 'rename'}
        onOpenChange={close}
        title={dialog === 'duplicate' ? `Copy “${activeName}”` : dialog === 'rename' ? `Rename “${activeName}”` : `New blank ${noun}`}
        intro={dialog === 'duplicate' ? `The copy opens as its own tab. “${activeName}” stays as it is.` : dialog === 'rename' ? 'The new name shows on the tab.' : `It opens as a new tab, empty and ready to build.`}
        initial={initial}
        confirmLabel={dialog === 'duplicate' ? 'Make the copy' : dialog === 'rename' ? 'Rename' : `Create the ${noun}`}
        pending={pending}
        error={problem}
        onConfirm={(name) => void (dialog === 'duplicate' ? copy(name) : dialog === 'rename' ? renameIt(name) : make(name))}
      />
      <ImportDialog open={dialog === 'import'} onOpenChange={close} kind={kind} campaignId={campaignId} onImported={onSwitch} />
      <VersionsDrawer open={dialog === 'versions'} onOpenChange={close} canvasId={activeId} campaignId={campaignId} kind={kind} name={activeName} canManage={canManage} flush={flush} onRestored={onAdopt} />
      <ConfirmDialog open={dialog === 'delete'} onOpenChange={close} title={`Delete “${activeName}”?`} confirmLabel={`Delete the ${noun}`} tone="danger" pending={remove.isPending} onConfirm={() => void deleteIt()}>
        This removes the {noun} and its saved versions for everyone in the workspace. Export it first if you may want it back.
      </ConfirmDialog>
    </div>
  )
}
