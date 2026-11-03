import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { inputClass } from '@/components/ui/Field'
import { newSinceWritten, personaPatch, SECTIONS, useDeletePersona, useGeneratePersonas, useUpdatePersona, type Persona } from '@/lib/personas'
import { TIERS } from '@/lib/onboarding'
import { useCanContribute } from '@/lib/workspaces'

const tierLabel = (tier: string | null) => TIERS.find((t) => t.value === tier)?.label

/** One persona: an archetype written from a segment's own evidence, with the real quotes behind it. */
export function PersonaCard({ persona, campaignId, onOpenSource }: { persona: Persona; campaignId: string; onOpenSource: (id: string) => void }) {
  const update = useUpdatePersona(campaignId)
  const remove = useDeletePersona(campaignId)
  const regenerate = useGeneratePersonas(campaignId)
  const canContribute = useCanContribute() // change, delete or refresh a persona: an owner, PM or researcher
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [name, setName] = useState(persona.name)
  const [description, setDescription] = useState(persona.description)
  const a = persona.attributes
  const patch = personaPatch(persona, { name, description })
  const valid = name.trim().length > 0 && description.trim().length > 0

  async function save() {
    if (!patch) return setEditing(false)
    try {
      await update.mutateAsync({ id: persona.id, patch })
      toast.success('Persona saved.')
      setEditing(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be saved.')
    }
  }

  async function refresh() {
    try {
      const result = await regenerate.mutateAsync([persona.segment_id!])
      if (result.personas.length > 0) toast.success('Persona refreshed.')
      else toast.info(result.skipped[0]?.reason ? `Not refreshed: ${result.skipped[0].reason}.` : 'It could not be refreshed.')
      if (result.failed.length > 0) toast.error(result.failed[0].error)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be refreshed.')
    }
  }

  async function drop() {
    try {
      await remove.mutateAsync(persona.id)
      toast.success('Persona deleted.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be deleted.')
    }
  }

  return (
    <Card role="article" className="flex flex-col gap-4" aria-label={`Persona: ${persona.name}`}>
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          {editing ? (
            <input aria-label="Persona name" className={inputClass} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          ) : (
            <h3 className="text-lg font-semibold tracking-tight text-ink">{persona.name}</h3>
          )}
          {!editing && canContribute && (
            <div className="flex shrink-0 gap-1">
              <button type="button" aria-label={`Edit ${persona.name}`} onClick={() => { setName(persona.name); setDescription(persona.description); setEditing(true) }} className="grid size-9 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
                <Pencil className="size-4" aria-hidden />
              </button>
              <button type="button" aria-label={`Delete ${persona.name}`} onClick={() => setConfirming(true)} className="grid size-9 place-items-center rounded-full text-muted hover:bg-inner hover:text-negative">
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          {persona.segment ? <Chip tone="accent">{persona.segment}{tierLabel(persona.tier) && tierLabel(persona.tier) !== persona.segment ? ` · ${tierLabel(persona.tier)}` : ''}</Chip> : <Chip>No segment</Chip>}
          {a.generated ? <span>Written from {a.insight_count ?? '?'} {a.insight_count === 1 ? 'insight' : 'insights'}</span> : <span>Added by hand</span>}
        </div>
      </header>

      {!editing && canContribute && newSinceWritten(persona) > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-inner bg-inner p-3 text-sm" role="status">
          <span className="text-ink">
            Written from {a.insight_count} {a.insight_count === 1 ? 'pain point' : 'pain points'}; there {persona.current_insight_count === 1 ? 'is' : 'are'} now {persona.current_insight_count}.
          </span>
          <Button size="sm" variant="secondary" loading={regenerate.isPending} onClick={refresh}>Refresh from the latest</Button>
        </div>
      )}

      {editing ? (
        <div className="space-y-3">
          <textarea aria-label="Persona description" className={`${inputClass} h-28 resize-y rounded-inner py-3`} value={description} maxLength={700} onChange={(e) => setDescription(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" loading={update.isPending} disabled={!patch || !valid} onClick={save}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink">{persona.description}</p>
      )}

      {confirming && (
        <div className="flex flex-wrap items-center gap-2 rounded-inner bg-inner p-3 text-sm">
          <span className="text-ink">Delete this persona?{a.generated ? ' Generating again will write a new one.' : ''}</span>
          <Button size="sm" variant="secondary" loading={remove.isPending} onClick={drop}>Yes, delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep</Button>
        </div>
      )}

      {SECTIONS.map(({ key, label }) =>
        a[key].length > 0 ? (
          <section key={key}>
            <h4 className="mb-1 text-sm font-semibold text-ink">{label}</h4>
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink">
              {a[key].map((t, i) => <li key={i}>{t}</li>)}
            </ul>
          </section>
        ) : null,
      )}

      {a.quotes.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold text-ink">In their own words</h4>
          <ul className="space-y-3">
            {a.quotes.map((q, i) => (
              <li key={i}>
                <blockquote className="border-l-2 border-accent pl-3 text-sm text-ink italic">“{q.quote}”</blockquote>
                <button type="button" onClick={() => onOpenSource(q.resource_id)} className="mt-1 pl-3 text-xs text-accent hover:underline">{q.resource_title}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  )
}
