import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field, inputClass } from '@/components/ui/Field'
import { profileSchema, type ProfileValues } from '@/lib/onboarding'
import { profilePatch, useUpdateWorkspace } from '@/lib/settings'
import type { Workspace } from '@/lib/workspaces'
import { zodResolver } from '@/lib/zodResolver'

const valuesOf = (w: Workspace): ProfileValues => ({
  company: w.company, industry: w.industry, domain: w.domain ?? '', targetAudience: w.target_audience ?? '', ownerRole: w.owner_role ?? '',
})

/** The business profile from setup. The product, audience and campaign goal are what the AI is told when it writes roadmap cards and PRDs. */
export function WorkspaceForm({ workspace, canManage }: { workspace: Workspace; canManage: boolean }) {
  const update = useUpdateWorkspace(workspace.id)
  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<ProfileValues>({ resolver: zodResolver(profileSchema), defaultValues: valuesOf(workspace) })
  useEffect(() => reset(valuesOf(workspace)), [workspace, reset]) // saved values arriving from the server become the form's baseline
  const patch = profilePatch(workspace, useWatch({ control }) as ProfileValues)

  async function save(values: ProfileValues) {
    const changes = profilePatch(workspace, values)
    if (!changes) return
    try {
      await update.mutateAsync(changes)
      toast.success('Business profile saved.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be saved.')
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-ink">Business profile</h2>
      <p className="mt-1 mb-4 text-sm text-muted">Synapsed tells the AI about your product when it writes roadmap cards and PRDs, so keep these accurate.</p>
      <form onSubmit={handleSubmit(save)} className="space-y-4" aria-label="Business profile">
        <fieldset disabled={!canManage} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Company" error={errors.company?.message}>
              <input className={inputClass} autoComplete="organization" {...register('company')} />
            </Field>
            <Field label="Industry" error={errors.industry?.message}>
              <input className={inputClass} {...register('industry')} />
            </Field>
          </div>
          <Field label="What does your product do?" hint="One sentence is plenty. This is what PRDs are written about." error={errors.domain?.message}>
            <input className={inputClass} placeholder="Invoicing and expenses for finance teams" {...register('domain')} />
          </Field>
          <Field label="Who is it for?" error={errors.targetAudience?.message}>
            <input className={inputClass} placeholder="Finance managers at growing companies" {...register('targetAudience')} />
          </Field>
          <Field label="Your role" error={errors.ownerRole?.message}>
            <input className={inputClass} placeholder="Head of Product" {...register('ownerRole')} />
          </Field>
        </fieldset>
        {canManage ? (
          <div className="flex gap-2">
            <Button type="submit" loading={update.isPending} disabled={!patch}>Save changes</Button>
            {patch && <Button type="button" variant="ghost" onClick={() => reset(valuesOf(workspace))}>Undo changes</Button>}
          </div>
        ) : (
          <p className="text-sm text-muted">Only an owner or PM can change this.</p>
        )}
      </form>
    </Card>
  )
}
