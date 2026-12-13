import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field, inputClass } from '@/components/ui/Field'
import { Skeleton } from '@/components/ui/Skeleton'
import type { Campaign } from '@/lib/campaigns'
import { campaignSchema, MAX_SEGMENTS, MAX_WEIGHT, segmentSchema, TIER_WEIGHT, TIERS, weightText } from '@/lib/onboarding'
import { campaignPatch, useCreateSegment, useDeleteSegment, useUpdateCampaign, useUpdateSegment } from '@/lib/settings'
import { useScrollToHash } from '@/lib/useScrollToHash'
import { useSegments, type Segment } from '@/lib/vault'
import { zodResolver } from '@/lib/zodResolver'
import { z } from 'zod'

const detailsSchema = campaignSchema.pick({ name: true, goal: true })
type Details = z.infer<typeof detailsSchema>
const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message : fallback)

function CampaignDetails({ campaign, canManage }: { campaign: Campaign; canManage: boolean }) {
  const update = useUpdateCampaign(campaign.id)
  const values = (c: Campaign): Details => ({ name: c.name, goal: c.goal ?? '' })
  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<Details>({ resolver: zodResolver(detailsSchema), defaultValues: values(campaign) })
  useEffect(() => reset(values(campaign)), [campaign, reset])
  const patch = campaignPatch(campaign, useWatch({ control }) as Details)

  async function save(edit: Details) {
    const changes = campaignPatch(campaign, edit)
    if (!changes) return
    try {
      await update.mutateAsync(changes)
      toast.success('Campaign saved.')
    } catch (e) {
      fail(e, 'It could not be saved.')
    }
  }

  return (
    <form onSubmit={handleSubmit(save)} className="space-y-4" aria-label="Campaign details">
      <fieldset disabled={!canManage} className="space-y-4">
        <Field label="Campaign name" error={errors.name?.message}>
          <input className={inputClass} {...register('name')} />
        </Field>
        <Field label="What do you want to learn?" hint="The AI keeps this in mind when it writes roadmap cards and PRDs. For example, whether the product will launch well." error={errors.goal?.message}>
          <input className={inputClass} placeholder="Why do enterprise customers leave?" {...register('goal')} />
        </Field>
      </fieldset>
      {canManage && (
        <div className="flex gap-2">
          <Button type="submit" loading={update.isPending} disabled={!patch}>Save changes</Button>
          {patch && <Button type="button" variant="ghost" onClick={() => reset(values(campaign))}>Undo changes</Button>}
        </div>
      )}
    </form>
  )
}

function SegmentRow({ segment, canManage }: { segment: Segment; canManage: boolean }) {
  const update = useUpdateSegment()
  const remove = useDeleteSegment()
  const [name, setName] = useState(segment.name)
  const [tier, setTier] = useState(segment.tier)
  const [weight, setWeight] = useState(String(segment.weight))
  const [confirming, setConfirming] = useState(false)
  const parsed = segmentSchema.safeParse({ name, tier, weight: Number(weight) })
  const changed = name !== segment.name || tier !== segment.tier || Number(weight) !== Number(segment.weight)
  const used = segment.resources + segment.insights

  return (
    <li className="space-y-2">
      <div className="grid grid-cols-[1fr_5.5rem_auto] gap-2 sm:grid-cols-[1fr_9rem_5.5rem_auto_auto]">
        <input aria-label={`${segment.name} name`} className={`${inputClass} col-span-3 sm:col-span-1`} value={name} disabled={!canManage} onChange={(e) => setName(e.target.value)} />
        <select aria-label={`${segment.name} type`} className={inputClass} value={tier} disabled={!canManage} onChange={(e) => { setTier(e.target.value as Segment['tier']); setWeight(String(TIER_WEIGHT[e.target.value as keyof typeof TIER_WEIGHT] ?? 1)) }}>
          {TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <input aria-label={`${segment.name} weight`} type="number" step="0.5" min="0.5" max={MAX_WEIGHT} className={inputClass} value={weight} disabled={!canManage} onChange={(e) => setWeight(e.target.value)} />
        {canManage && (
          <>
            <Button type="button" variant="secondary" size="sm" className="h-11" disabled={!changed || !parsed.success} loading={update.isPending}
              aria-label={`Save ${segment.name}`}
              onClick={() => update.mutate({ id: segment.id, patch: { name: name.trim(), tier, weight: Number(weight) } }, { onSuccess: () => toast.success('Segment saved.'), onError: (e) => fail(e, 'It could not be saved.') })}>
              Save
            </Button>
            <button type="button" aria-label={`Remove ${segment.name}`} onClick={() => setConfirming(true)} className="grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-inner hover:text-negative">
              <Trash2 className="size-4" aria-hidden />
            </button>
          </>
        )}
      </div>
      {!parsed.success && changed && <p role="alert" className="px-2 text-xs text-negative">{parsed.error.issues[0].message}</p>}
      <p className="px-2 text-xs text-muted">One {segment.name} customer counts as {weightText(weight || 0)} a typical one. Choosing a type fills in a usual weight; you can change it.</p>
      <p className="px-2 text-xs text-muted">{used === 0 ? 'Not used by any source yet' : `Used by ${segment.resources} ${segment.resources === 1 ? 'source' : 'sources'} and ${segment.insights} ${segment.insights === 1 ? 'insight' : 'insights'}`}</p>
      {confirming && (
        <div className="flex flex-wrap items-center gap-2 rounded-inner bg-inner p-3 text-sm">
          <span className="text-ink">{used > 0 ? `Remove ${segment.name}? Its sources and insights stay but lose this tag.` : `Remove ${segment.name}?`}</span>
          <Button size="sm" variant="secondary" loading={remove.isPending} onClick={() => remove.mutate(segment.id, { onSuccess: () => toast.success('Segment removed.'), onError: (e) => fail(e, 'It could not be removed.') })}>Yes, remove</Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep it</Button>
        </div>
      )}
    </li>
  )
}

function AddSegment({ campaignId }: { campaignId: string }) {
  const create = useCreateSegment(campaignId)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [tier, setTier] = useState<Segment['tier']>('other')
  const [weight, setWeight] = useState('1')
  const parsed = segmentSchema.safeParse({ name, tier, weight: Number(weight) })
  if (!open) return <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}><Plus className="size-4" aria-hidden /> Add segment</Button>
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[1fr_5.5rem] gap-2 sm:grid-cols-[1fr_9rem_5.5rem]">
        <input aria-label="New segment name" className={`${inputClass} col-span-2 sm:col-span-1`} value={name} placeholder="Segment name" onChange={(e) => setName(e.target.value)} />
        <select aria-label="New segment type" className={inputClass} value={tier} onChange={(e) => { setTier(e.target.value as Segment['tier']); setWeight(String(TIER_WEIGHT[e.target.value as keyof typeof TIER_WEIGHT] ?? 1)) }}>
          {TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <input aria-label="New segment weight" type="number" step="0.5" min="0.5" max={MAX_WEIGHT} className={inputClass} value={weight} onChange={(e) => setWeight(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={!parsed.success} loading={create.isPending}
          onClick={() => create.mutate({ name: name.trim(), tier, weight: Number(weight) }, { onSuccess: () => { toast.success('Segment added.'); setName(''); setWeight('1'); setOpen(false) }, onError: (e) => fail(e, 'It could not be added.') })}>
          Add
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  )
}

/** The campaign from setup: its name and goal, and the customer segments that weight how problems are ranked. */
export function CampaignForm({ campaign, canManage }: { campaign: Campaign; canManage: boolean }) {
  const segments = useSegments(campaign.id)
  useScrollToHash(!segments.isLoading) // /settings/campaign#segments, from the scoring explainer, lands on the weights
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="text-base font-semibold text-ink">Campaign</h2>
        <p className="mt-1 mb-4 text-sm text-muted">Settings for <strong className="text-ink">{campaign.name}</strong>, the campaign you are looking at.</p>
        <CampaignDetails campaign={campaign} canManage={canManage} />
      </Card>
      <Card id="segments" className="scroll-mt-20">
        <h2 className="text-base font-semibold text-ink">Customer segments</h2>
        <p className="mt-1 mb-4 text-sm text-muted">
          A weight says how much a customer group counts when problems are ranked. A problem raised by an Enterprise customer (weight 3) counts three times as much as the same problem from a Free user (weight 1). Changing a weight recalculates every score straight away.
        </p>
        {segments.isLoading ? <Skeleton className="h-11 w-full" /> : segments.isError ? (
          <p role="alert" className="text-sm text-negative">{segments.error.message}</p>
        ) : (
          <div className="space-y-4">
            {segments.data?.length === 0 && <p className="text-sm text-muted">No segments yet. Without them every customer counts the same.</p>}
            <ul className="space-y-4">{segments.data?.map((s) => <SegmentRow key={`${s.id}:${s.name}:${s.tier}:${s.weight}`} segment={s} canManage={canManage} />)}</ul>
            {canManage && ((segments.data?.length ?? 0) >= MAX_SEGMENTS ? <p className="text-sm text-muted">A campaign can have at most {MAX_SEGMENTS} segments.</p> : <AddSegment campaignId={campaign.id} />)}
          </div>
        )}
        {!canManage && <p className="mt-3 text-sm text-muted">Only an owner or PM can change this.</p>}
      </Card>
    </div>
  )
}
