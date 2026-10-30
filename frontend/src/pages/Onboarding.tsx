import { FlaskConical, Upload } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { CampaignFields } from '@/components/campaigns/CampaignFields'
import { ProductGallery, StageGallery } from '@/components/campaigns/TemplateGallery'
import { StepRail } from '@/components/onboarding/StepRail'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field, inputClass } from '@/components/ui/Field'
import { EMPTY_SETUP, setupSchema, type SetupValues } from '@/lib/onboarding'
import { needsStage, presetFor, type Stage, type StartOption } from '@/lib/templates'
import { useCreateSetup, useWorkspaces } from '@/lib/workspaces'
import { zodResolver } from '@/lib/zodResolver'
import { Loading, Skeleton } from '@/components/ui/Skeleton'

type Step = 'business' | 'campaign' | 'data'

const STEP_FIELDS: Record<Exclude<Step, 'data'>, Parameters<ReturnType<typeof useForm<SetupValues>>['trigger']>[0]> = {
  business: ['profile.company', 'profile.industry', 'profile.domain', 'profile.targetAudience', 'profile.ownerRole'],
  campaign: ['campaign.name', 'campaign.goal', 'campaign.segments'],
}

const STEP_TITLES: Record<Step, string> = { business: 'Your business', campaign: 'Your campaign', data: 'Your data' }

const STEP_WHY: Record<Step, string> = {
  business: 'So problems and PRDs are described in your product’s own terms.',
  campaign: 'A campaign holds the sources for one question. Segments say whose problems count for more.',
  data: 'Start with a ready-made demo, or add your own files.',
}

export default function Onboarding() {
  const navigate = useNavigate()
  const { data: workspaces = [], isLoading } = useWorkspaces()
  const workspace = workspaces[0] ?? null
  const needsProfile = !isLoading && !workspace
  const steps: Step[] = needsProfile ? ['business', 'campaign', 'data'] : ['campaign', 'data']
  const [step, setStep] = useState<Step | null>(null) // null = the first step, which is only known once the workspaces have loaded
  const create = useCreateSetup()

  const form = useForm<SetupValues>({
    resolver: (values, context, options) => zodResolver(setupSchema(needsProfile))(values, context, options),
    defaultValues: EMPTY_SETUP,
  })
  const { register, formState, trigger, handleSubmit } = form
  const errors = formState.errors
  const [option, setOption] = useState<StartOption | undefined>()
  const [stage, setStage] = useState<Stage['id'] | undefined>()

  // The kind of product sets the customer groups; its stage sets the name and the question. Everything stays editable below.
  function fill(preset: ReturnType<typeof presetFor>) {
    form.setValue('campaign.name', preset.name, { shouldDirty: true })
    form.setValue('campaign.goal', preset.goal, { shouldDirty: true })
    form.setValue('campaign.segments', preset.segments, { shouldDirty: true })
  }
  function chooseProduct(next: StartOption) {
    setOption(next)
    setStage(undefined)
    fill(presetFor(next)) // a named product waits for its stage to fill the name and question
  }
  function chooseStage(next: Stage) {
    if (!option) return
    setStage(next.id)
    fill(presetFor(option, next))
  }

  const current: Step = step && steps.includes(step) ? step : steps[0]

  async function next() {
    if (current === 'data') return
    if (await trigger(STEP_FIELDS[current])) setStep(steps[steps.indexOf(current) + 1])
  }

  const submit = (withDemo: boolean) =>
    handleSubmit(async (values) => {
      try {
        const result = await create.mutateAsync({ values, workspaceId: workspace?.id ?? null, withDemo })
        if (result.demoError) toast.error(`Your campaign is ready, but the demo did not load: ${result.demoError}`)
        else if (result.demoLoaded) toast.success('Demo sandbox loaded. Have a look around.')
        navigate(withDemo ? '/dashboard' : '/vault', { replace: true })
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
      }
    })()

  return (
    <>
      <PageHeader
        title={workspace ? 'New campaign' : 'Welcome to Synapsed'}
        subtitle={workspace ? 'A campaign groups the sources for one research question.' : 'Tell us a little about your product so we can set up your first campaign.'}
      />
      <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[17rem_1fr] lg:items-start">
      <StepRail steps={steps.map((id) => ({ id, title: STEP_TITLES[id], why: STEP_WHY[id] }))} current={current} />
      <Card className="p-6 sm:p-8">
        {isLoading && (
          <Loading label="Loading" className="space-y-4">
            <Skeleton className="h-11 w-full rounded-full" />
            <Skeleton className="h-11 w-full rounded-full" />
            <Skeleton className="h-11 w-2/3 rounded-full" />
          </Loading>
        )}

        {!isLoading && current === 'business' && (
          <section className="space-y-4" aria-label="Your business">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Company" error={errors.profile?.company?.message}>
                <input className={inputClass} autoComplete="organization" placeholder="Acme Inc." {...register('profile.company')} />
              </Field>
              <Field label="Industry" error={errors.profile?.industry?.message}>
                <input className={inputClass} placeholder="B2B software" {...register('profile.industry')} />
              </Field>
            </div>
            <Field label="What does your product do?" hint="One sentence is plenty." error={errors.profile?.domain?.message}>
              <input className={inputClass} placeholder="Invoicing and expenses for finance teams" {...register('profile.domain')} />
            </Field>
            <Field label="Who is it for?" error={errors.profile?.targetAudience?.message}>
              <input className={inputClass} placeholder="Finance managers at growing companies" {...register('profile.targetAudience')} />
            </Field>
            <Field label="Your role" error={errors.profile?.ownerRole?.message}>
              <input className={inputClass} placeholder="Head of Product" {...register('profile.ownerRole')} />
            </Field>
          </section>
        )}

        {!isLoading && current === 'campaign' && (
          <section className="space-y-4" aria-label="Your campaign">
            <section aria-labelledby="product-type" className="rounded-card border border-line p-4">
              <h2 id="product-type" className="text-sm font-semibold text-ink">Your kind of product</h2>
              <p className="mt-0.5 mb-3 text-xs text-muted">It sets up your customer groups for you. Next you choose what you want to learn, and you can change everything below.</p>
              <ProductGallery onPick={chooseProduct} includeSample={false} picked={option?.id} />
            </section>
            {option && needsStage(option) && (
              <section aria-labelledby="research-stage" className="rounded-card border border-line p-4">
                <h2 id="research-stage" className="text-sm font-semibold text-ink">Where is your product right now?</h2>
                <p className="mt-0.5 mb-3 text-xs text-muted">Pick where your product is right now. It fills in the campaign name and question below.</p>
                <StageGallery onPick={chooseStage} picked={stage} />
              </section>
            )}
            <CampaignFields form={form} />
          </section>
        )}

        {!isLoading && current === 'data' && (
          <section aria-label="Your data">
            <p className="mb-4 text-sm text-muted">How would you like to start?</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <button
                type="button"
                disabled={create.isPending}
                onClick={() => submit(true)}
                className="group rounded-card bg-accent-gradient p-6 text-left text-white shadow-card transition-transform hover:-translate-y-1 disabled:opacity-60"
              >
                <span className="grid size-10 place-items-center rounded-full bg-white/20">
                  <FlaskConical className="size-5" aria-hidden />
                </span>
                <span className="mt-4 block text-base font-semibold">Explore the demo sandbox</span>
                <span className="mt-1 block text-sm text-white/80">About forty invented interviews, tickets and surveys over eight weeks, already analysed. Nothing to upload.</span>
              </button>
              <button
                type="button"
                disabled={create.isPending}
                onClick={() => submit(false)}
                className="rounded-card border border-line bg-inner p-6 text-left transition-transform hover:-translate-y-1 disabled:opacity-60"
              >
                <span className="grid size-10 place-items-center rounded-full bg-accent-tint text-accent">
                  <Upload className="size-5" aria-hidden />
                </span>
                <span className="mt-4 block text-base font-semibold text-ink">Upload my own data</span>
                <span className="mt-1 block text-sm text-muted">Start with an empty campaign and add your sources in the Knowledge Vault.</span>
              </button>
            </div>
            {create.isPending && (
              <p role="status" className="mt-4 text-sm text-muted">
                Setting things up…
              </p>
            )}
          </section>
        )}

        {!isLoading && (
          <div className="mt-8 flex items-center justify-between">
            {steps.indexOf(current) > 0 ? (
              <Button type="button" variant="ghost" disabled={create.isPending} onClick={() => setStep(steps[steps.indexOf(current) - 1])}>
                Back
              </Button>
            ) : (
              <span />
            )}
            {current !== 'data' && (
              <Button type="button" onClick={next}>
                Continue
              </Button>
            )}
          </div>
        )}
      </Card>
      </div>
    </>
  )
}
