import { Plus, Sparkles, Users } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field, inputClass } from '@/components/ui/Field'
import { FadeIn, ListCardSkeleton, Loading } from '@/components/ui/Skeleton'
import { generationSummary, useCreatePersona, useGeneratePersonas, usePersonas, type GeneratedPersonas } from '@/lib/personas'
import { useCanContribute } from '@/lib/workspaces'
import type { Segment } from '@/lib/vault'
import { PersonaCard } from './PersonaCard'

function AddPersona({ campaignId, segments, onDone }: { campaignId: string; segments: Segment[]; onDone: () => void }) {
  const create = useCreatePersona(campaignId)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [segmentId, setSegmentId] = useState('')
  const valid = name.trim().length > 0 && description.trim().length > 0

  async function add() {
    try {
      await create.mutateAsync({ name: name.trim(), description: description.trim(), segment_id: segmentId || null })
      toast.success('Persona added.')
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be added.')
    }
  }

  return (
    <Card className="space-y-4" aria-label="Add a persona">
      <p className="text-sm text-muted">Add a persona you know from outside the data. It stays as you wrote it, and generating never replaces it.</p>
      <Field label="Name" hint="An archetype such as “The Month-End Reporter”, not a person's name.">
        <input className={inputClass} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Description">
        <textarea className={`${inputClass} h-24 resize-y rounded-inner py-3`} value={description} maxLength={700} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="Customer segment">
        <select className={inputClass} value={segmentId} onChange={(e) => setSegmentId(e.target.value)}>
          <option value="">No segment</option>
          {segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <div className="flex gap-2">
        <Button loading={create.isPending} disabled={!valid} onClick={add}>Add persona</Button>
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  )
}

/** The fourth tab of the Roadmap page: who the customers are, one persona per segment, written from their own evidence. */
export default function PersonasTab({ campaignId, segments, onOpenSource }: { campaignId: string; segments: Segment[]; onOpenSource: (id: string) => void }) {
  const personas = usePersonas(campaignId)
  const generate = useGeneratePersonas(campaignId)
  const canContribute = useCanContribute() // add, write and change personas: an owner, PM or researcher
  const [adding, setAdding] = useState(false)
  const [last, setLast] = useState<GeneratedPersonas | null>(null)
  const list = personas.data ?? []

  async function write() {
    try {
      const result = await generate.mutateAsync()
      setLast(result)
      if (result.personas.length > 0) toast.success(generationSummary(result))
      else toast.info(generationSummary(result))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The personas could not be written.')
    }
  }

  if (personas.isLoading) return <Loading label="Loading personas"><ListCardSkeleton rows={4} /></Loading>
  if (personas.isError) {
    return (
      <Card className="py-12 text-center">
        <p role="alert" className="text-sm text-negative">{personas.error.message}</p>
        <Button className="mt-3" size="sm" onClick={() => personas.refetch()}>Try again</Button>
      </Card>
    )
  }

  return (
    <FadeIn className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted">
          One persona for each customer segment with enough analysed insights, written from what that segment said. Generating again replaces the ones it wrote before; the ones you add stay.
        </p>
        <div className="flex gap-2">
          {canContribute && <Button variant="secondary" onClick={() => setAdding(true)} disabled={adding}><Plus className="size-4" aria-hidden /> Add by hand</Button>}
          {canContribute && <Button loading={generate.isPending} onClick={write}><Sparkles className="size-4" aria-hidden /> {list.some((p) => p.attributes.generated) ? 'Generate again' : 'Generate personas'}</Button>}
        </div>
      </div>

      {generate.isPending && <p role="status" className="text-sm text-muted">Writing a persona for each segment. This can take half a minute.</p>}

      {last && (last.skipped.length > 0 || last.failed.length > 0) && (
        <Card className="space-y-1 text-sm" aria-label="What was not written">
          {last.skipped.map((s) => <p key={s.segment} className="text-muted"><strong className="text-ink">{s.segment}:</strong> {s.reason}.</p>)}
          {last.failed.map((f) => <p key={f.segment} role="alert" className="text-negative"><strong>{f.segment}:</strong> {f.error}</p>)}
        </Card>
      )}

      {adding && <AddPersona campaignId={campaignId} segments={segments} onDone={() => setAdding(false)} />}

      {list.length === 0 && !adding ? (
        <Card className="grid place-items-center gap-3 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-accent-tint text-accent"><Users className="size-6" aria-hidden /></span>
          <h2 className="text-lg font-semibold text-ink">No personas yet</h2>
          <p className="max-w-md text-sm text-muted">Generate them from your analysed sources, or add one you already know. A segment needs at least two analysed insights with quotes.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {list.map((p) => <PersonaCard key={p.id} persona={p} campaignId={campaignId} onOpenSource={onOpenSource} />)}
        </div>
      )}
    </FadeIn>
  )
}
