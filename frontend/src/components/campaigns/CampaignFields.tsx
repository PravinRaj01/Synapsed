import { Plus, Trash2 } from 'lucide-react'
import { useFieldArray, type UseFormReturn } from 'react-hook-form'
import { WeightPreview } from '@/components/onboarding/WeightPreview'
import { Button } from '@/components/ui/Button'
import { Field, inputClass } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { DEFAULT_SEGMENTS, MAX_SEGMENTS, TIER_WEIGHT, TIERS, type SetupValues } from '@/lib/onboarding'

/**
 * The campaign's name, what it should find out and its customer segments with their weights. It is the same form
 * in the New campaign popup and in onboarding, so the form's own state (`form`) is passed in.
 */
export function CampaignFields({ form }: { form: UseFormReturn<SetupValues> }) {
  const { register, control, formState } = form
  const segments = useFieldArray({ control, name: 'campaign.segments' })
  const errors = formState.errors
  const typedSegments = form.watch('campaign.segments')

  return (
    <div className="space-y-4">
      <section aria-labelledby="about-campaign" className="space-y-4 rounded-card border border-line p-4">
        <h2 id="about-campaign" className="text-sm font-semibold text-ink">About the campaign</h2>
        <Field label="Campaign name" error={errors.campaign?.name?.message}>
          <input className={inputClass} placeholder="Q4 churn research" {...register('campaign.name')} />
        </Field>
        <Field label="What do you want to learn?" hint="Optional. It keeps the research focused." error={errors.campaign?.goal?.message}>
          <input className={inputClass} placeholder="Why do enterprise customers leave?" {...register('campaign.goal')} />
        </Field>
      </section>

      <section aria-labelledby="customer-segments" className="rounded-card border border-line p-4">
        <h2 id="customer-segments" className="text-sm font-semibold text-ink">Customer segments</h2>
        <p className="mt-0.5 mb-3 px-0 text-xs text-muted">
          A weight says how much a customer group counts when problems are ranked. A problem raised by an Enterprise customer (weight 3) counts three times as much as the same problem from a Free user (weight 1).
        </p>
        <ul className="space-y-2">
          {segments.fields.map((field, i) => (
            <li key={field.id} className="grid grid-cols-[1fr_5.5rem_auto] gap-2 sm:grid-cols-[1fr_9rem_5.5rem_auto]">
              <input aria-label={`Segment ${i + 1} name`} className={cn(inputClass, 'col-span-3 sm:col-span-1')} {...register(`campaign.segments.${i}.name`)} />
              <select aria-label={`Segment ${i + 1} type`} className={inputClass} {...register(`campaign.segments.${i}.tier`, { onChange: (e) => form.setValue(`campaign.segments.${i}.weight`, TIER_WEIGHT[e.target.value as keyof typeof TIER_WEIGHT] ?? 1, { shouldDirty: true }) })}>
                {TIERS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <input aria-label={`Segment ${i + 1} weight`} type="number" step="0.5" min="0.5" max="20" className={inputClass} {...register(`campaign.segments.${i}.weight`, { valueAsNumber: true })} />
              <button
                type="button"
                onClick={() => segments.remove(i)}
                aria-label={`Remove segment ${i + 1}`}
                className="grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-inner hover:text-negative"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
              {errors.campaign?.segments?.[i] && (
                <p role="alert" className="col-span-full px-2 text-xs text-negative">
                  {errors.campaign.segments[i]?.name?.message ?? errors.campaign.segments[i]?.weight?.message}
                </p>
              )}
            </li>
          ))}
        </ul>
        {errors.campaign?.segments?.message && (
          <p role="alert" className="mt-2 px-2 text-xs text-negative">
            {errors.campaign.segments.message}
          </p>
        )}
        {errors.campaign?.segments?.root?.message && (
          <p role="alert" className="mt-2 px-2 text-xs text-negative">
            {errors.campaign.segments.root.message}
          </p>
        )}
        <div className="mt-4"><WeightPreview segments={typedSegments ?? []} /></div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={segments.fields.length >= MAX_SEGMENTS} onClick={() => segments.append({ name: '', tier: 'other', weight: 1 })}>
            <Plus className="size-4" aria-hidden /> Add segment
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => segments.replace(DEFAULT_SEGMENTS)}>
            Reset to defaults
          </Button>
        </div>
      </section>
    </div>
  )
}
