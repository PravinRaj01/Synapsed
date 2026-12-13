import { Check, Eye, Loader2, RotateCcw, Trash2, X } from 'lucide-react'
import { Chip, type Tone } from '@/components/ui/Chip'
import { relativeDay } from '@/lib/dates'
import { useWide } from '@/lib/useWide'
import { SOURCE_TYPE_LABEL, type Source } from '@/lib/vaultLogic'

const STATUS: Record<Source['status'], { label: string; tone: Tone }> = {
  staged: { label: 'Awaiting approval', tone: 'warning' },
  approved: { label: 'Approved', tone: 'positive' },
  rejected: { label: 'Rejected', tone: 'negative' },
}

type Props = {
  sources: Source[]
  selected: Set<string>
  busy: Set<string>
  onSelect: (ids: Set<string>) => void
  onOpen: (id: string) => void
  onApprove: (id: string) => void
  onReject: (id: string) => void
  /** Put a rejected source back to awaiting approval. */
  onRestore: (id: string) => void
  /** Ask to delete a rejected source (the page confirms first). */
  onDelete: (id: string) => void
  /** A viewer only looks: no selecting, approving, rejecting, restoring or deleting. */
  readOnly?: boolean
  /** A bulk action under way: the source it is on now, those still waiting, and what it does ("Approving"). */
  working?: { current: string; queued: Set<string>; verb: string } | null
  /** While a bulk action runs, selection and row actions wait; reading a source still works. */
  locked?: boolean
}

/** Where a source stands in a bulk action under way, shown in place of its status line. */
function JobState({ id, working }: { id: string; working: Props['working'] }) {
  if (working?.current === id) {
    return (
      <span className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-accent">
        <Loader2 className="size-3.5 animate-spin" aria-hidden /> {working.verb}…
      </span>
    )
  }
  if (working?.queued.has(id)) return <span className="mt-1 block text-xs text-muted">Queued</span>
  return null
}

/** The sources as a table: tick rows for bulk actions, open one to read it, approve and reject in place, or restore or delete a rejected one. */
export function SourcesTable({ sources, selected, busy, onSelect, onOpen, onApprove, onReject, onRestore, onDelete, readOnly = false, working = null, locked = false }: Props) {
  const wide = useWide()
  const allSelected = sources.length > 0 && sources.every((s) => selected.has(s.id))
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onSelect(next)
  }
  if (!wide) {
    // A phone has no room for columns: one card per source, with its actions in reach.
    return (
      <ul className="divide-y divide-line">
        {sources.map((s) => {
          const status = STATUS[s.status]
          const wait = busy.has(s.id) || locked
          const job = working?.current === s.id || working?.queued.has(s.id)
          return (
            <li key={s.id} aria-busy={working?.current === s.id || undefined} className="flex gap-3 py-4">
              {!readOnly && <input type="checkbox" aria-label={`Select ${s.title}`} checked={selected.has(s.id)} disabled={locked} onChange={() => toggle(s.id)} className="mt-1 size-4 shrink-0 accent-[var(--accent)] disabled:opacity-50" />}
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => onOpen(s.id)} className="block max-w-full truncate text-left text-sm font-medium text-ink">
                  {s.title}
                </button>
                <p className="mt-0.5 text-xs text-muted">
                  {SOURCE_TYPE_LABEL[s.source_type] ?? s.source_type} · {s.segment ?? 'No segment'} · {relativeDay(s.created_at)}
                </p>
                {s.duplicate_of && <p className="mt-0.5 text-xs text-warning">Possible duplicate of {s.duplicate_title}</p>}
                {s.pii_note && <p className="mt-0.5 text-xs text-warning">Check for names before approving</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone={status.tone}>{status.label}</Chip>
                  {job ? <JobState id={s.id} working={working} /> : s.status === 'approved' && <span className="text-xs text-muted">{s.analyzed_at ? 'Analysed' : 'Not analysed yet'}</span>}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" aria-label={`Open ${s.title}`} onClick={() => onOpen(s.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-inner px-3 text-xs font-medium text-ink">
                    <Eye className="size-3.5" aria-hidden /> Read
                  </button>
                  {s.status === 'staged' && !readOnly && (
                    <>
                      <button type="button" aria-label={`Approve ${s.title}`} disabled={wait} onClick={() => onApprove(s.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-positive-tint px-3 text-xs font-medium text-positive disabled:opacity-50">
                        <Check className="size-3.5" aria-hidden /> Approve
                      </button>
                      <button type="button" aria-label={`Reject ${s.title}`} disabled={wait} onClick={() => onReject(s.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-negative-tint px-3 text-xs font-medium text-negative disabled:opacity-50">
                        <X className="size-3.5" aria-hidden /> Reject
                      </button>
                    </>
                  )}
                  {s.status === 'rejected' && !readOnly && (
                    <>
                      <button type="button" aria-label={`Put ${s.title} back for review`} disabled={wait} onClick={() => onRestore(s.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-inner px-3 text-xs font-medium text-ink disabled:opacity-50">
                        <RotateCcw className="size-3.5" aria-hidden /> Put back
                      </button>
                      <button type="button" aria-label={`Delete ${s.title}`} disabled={wait} onClick={() => onDelete(s.id)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-negative-tint px-3 text-xs font-medium text-negative disabled:opacity-50">
                        <Trash2 className="size-3.5" aria-hidden /> Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    )
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="text-xs text-muted">
          <tr className="border-b border-line">
            <th className="w-10 py-3 pr-2 pl-1 font-medium">
              {!readOnly && <input type="checkbox" aria-label="Select all sources" checked={allSelected} disabled={locked} onChange={() => onSelect(allSelected ? new Set() : new Set(sources.map((s) => s.id)))} className="size-4 accent-[var(--accent)] disabled:opacity-50" />}
            </th>
            <th className="py-3 pr-4 font-medium">Source</th>
            <th className="py-3 pr-4 font-medium">Type</th>
            <th className="py-3 pr-4 font-medium">Segment</th>
            <th className="py-3 pr-4 font-medium">Status</th>
            <th className="py-3 pr-1 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {sources.map((s) => {
            const status = STATUS[s.status]
            const wait = busy.has(s.id) || locked
            const job = working?.current === s.id || working?.queued.has(s.id)
            return (
              <tr key={s.id} aria-busy={working?.current === s.id || undefined} className={`border-b border-line last:border-0 hover:bg-inner/60 ${working?.current === s.id ? 'bg-accent-tint/50' : ''}`}>
                <td className="py-3 pr-2 pl-1 align-top">
                  {!readOnly && <input type="checkbox" aria-label={`Select ${s.title}`} checked={selected.has(s.id)} disabled={locked} onChange={() => toggle(s.id)} className="mt-0.5 size-4 accent-[var(--accent)] disabled:opacity-50" />}
                </td>
                <td className="max-w-md py-3 pr-4 align-top">
                  <button type="button" onClick={() => onOpen(s.id)} className="block max-w-full truncate text-left font-medium text-ink hover:underline">
                    {s.title}
                  </button>
                  <span className="mt-0.5 block text-xs text-muted">
                    {relativeDay(s.created_at)} · {s.chars.toLocaleString()} characters{s.language && s.language !== 'en' ? ` · ${s.language.toUpperCase()}` : ''}
                  </span>
                  {s.pii_note && <span className="mt-0.5 block text-xs text-warning">Check for names before approving</span>}
                  {s.duplicate_of && <span className="mt-0.5 block text-xs text-warning">Possible duplicate of {s.duplicate_title}</span>}
                </td>
                <td className="py-3 pr-4 align-top text-muted">{SOURCE_TYPE_LABEL[s.source_type] ?? s.source_type}</td>
                <td className="py-3 pr-4 align-top text-muted">{s.segment ?? '—'}</td>
                <td className="py-3 pr-4 align-top">
                  <Chip tone={status.tone}>{status.label}</Chip>
                  {job ? <JobState id={s.id} working={working} /> : s.status === 'approved' && (
                    <span className="mt-1 block text-xs text-muted">{s.analyzed_at ? 'Analysed' : 'Not analysed yet'}</span>
                  )}
                </td>
                <td className="py-3 pr-1 align-top">
                  <div className="flex items-center justify-end gap-1">
                    <button type="button" aria-label={`Open ${s.title}`} onClick={() => onOpen(s.id)} className="grid size-8 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
                      <Eye className="size-4" aria-hidden />
                    </button>
                    {s.status === 'staged' && !readOnly && (
                      <>
                        <button type="button" aria-label={`Approve ${s.title}`} disabled={wait} onClick={() => onApprove(s.id)} className="grid size-8 place-items-center rounded-full text-positive hover:bg-positive-tint disabled:opacity-50">
                          <Check className="size-4" aria-hidden />
                        </button>
                        <button type="button" aria-label={`Reject ${s.title}`} disabled={wait} onClick={() => onReject(s.id)} className="grid size-8 place-items-center rounded-full text-negative hover:bg-negative-tint disabled:opacity-50">
                          <X className="size-4" aria-hidden />
                        </button>
                      </>
                    )}
                    {s.status === 'rejected' && !readOnly && (
                      <>
                        <button type="button" aria-label={`Put ${s.title} back for review`} title="Put back for review" disabled={wait} onClick={() => onRestore(s.id)} className="grid size-8 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink disabled:opacity-50">
                          <RotateCcw className="size-4" aria-hidden />
                        </button>
                        <button type="button" aria-label={`Delete ${s.title}`} title="Delete" disabled={wait} onClick={() => onDelete(s.id)} className="grid size-8 place-items-center rounded-full text-negative hover:bg-negative-tint disabled:opacity-50">
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
