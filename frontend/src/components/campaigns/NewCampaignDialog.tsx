import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { EMPTY_SETUP, setupSchema, type SetupValues } from '@/lib/onboarding'
import { needsStage, presetFor, type Preset, type Stage, type StartOption } from '@/lib/templates'
import { useActiveWorkspaceId, useCreateSetup } from '@/lib/workspaces'
import { zodResolver } from '@/lib/zodResolver'
import { useNewCampaign } from '@/stores/newCampaign'
import { CampaignFields } from './CampaignFields'
import { StepProgress } from './StepProgress'
import { ProductGallery, StageGallery } from './TemplateGallery'

type Step = 'product' | 'stage' | 'details'

/**
 * The New campaign popup, in up to three steps. First the kind of product, which says who counts (the customer groups).
 * Then, for a named kind of product, the stage it is at, which says what you want to learn. Last the name, question and
 * groups, filled in and open to change. Blank and the sample data skip the stage.
 */
export function NewCampaignDialog() {
  const { open, hide } = useNewCampaign()
  const navigate = useNavigate()
  const workspaceId = useActiveWorkspaceId()
  const create = useCreateSetup()
  const [option, setOption] = useState<StartOption | null>(null)
  const [preset, setPreset] = useState<Preset | null>(null)
  const form = useForm<SetupValues>({ resolver: zodResolver(setupSchema(false)), defaultValues: EMPTY_SETUP })

  // Each time it opens it starts again at the first step.
  useEffect(() => {
    if (open) {
      setOption(null)
      setPreset(null)
      form.reset(EMPTY_SETUP)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `form` is a new object each render; only opening matters
  }, [open])

  const step: Step = !option ? 'product' : preset ? 'details' : 'stage'
  const total = option && !needsStage(option) ? 2 : 3
  const position = step === 'product' ? 1 : step === 'stage' ? 2 : total

  function fill(next: Preset) {
    setPreset(next)
    form.reset({ ...EMPTY_SETUP, campaign: { name: next.name, goal: next.goal, segments: next.segments } })
  }
  const chooseProduct = (next: StartOption) => {
    setOption(next)
    if (!needsStage(next)) fill(presetFor(next)) // Blank and the sample are complete as they are
  }
  const chooseStage = (stage: Stage) => option && fill(presetFor(option, stage))
  const back = () => {
    if (step === 'details' && option && needsStage(option)) setPreset(null) // back to the stage, keeping the product
    else {
      setOption(null)
      setPreset(null)
    }
  }

  const submit = form.handleSubmit(async (values) => {
    if (!preset) return
    try {
      const result = await create.mutateAsync({ values, workspaceId, withDemo: preset.sample })
      if (result.demoError) toast.error(`Your campaign is ready, but the sample data did not load: ${result.demoError}`)
      else if (result.demoLoaded) toast.success('Sample data loaded. Have a look around.')
      else toast.success('Campaign created. Add your first sources.')
      hide()
      navigate(preset.sample ? '/dashboard' : '/vault')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    }
  })

  const TITLE: Record<Step, string> = { product: 'Start a campaign', stage: 'Where is your product right now?', details: 'Check and create' }
  const HELP: Record<Step, string> = {
    product: 'Pick the kind of product you are researching. It sets up your customer groups. Next you choose what you want to learn.',
    stage: `Pick where ${option?.title ?? 'your product'} is right now. It sets the research question. Next you check the details and create the campaign.`,
    details: preset?.sample
      ? 'This loads about forty invented, already-analysed sources into a new campaign, and opens the dashboard. Nothing is uploaded.'
      : 'Change anything you like. Creating the campaign opens the Knowledge Vault, where you add the feedback to analyse.',
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && !create.isPending && hide()}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <div className="mb-5 space-y-4">
            <StepProgress step={position} total={total} label="Campaign setup progress" />
            <div className="flex items-start justify-between gap-4">
              <div>
                <Dialog.Title className="text-lg font-semibold text-ink">{TITLE[step]}</Dialog.Title>
                <p className="mt-0.5 text-xs text-muted">{HELP[step]}</p>
              </div>
              <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
                <X className="size-5" aria-hidden />
              </Dialog.Close>
            </div>
          </div>

          {step === 'product' && <ProductGallery onPick={chooseProduct} />}

          {step === 'stage' && (
            <>
              <StageGallery onPick={chooseStage} />
              <div className="mt-6"><Button type="button" variant="ghost" onClick={back}>Back</Button></div>
            </>
          )}

          {step === 'details' && preset && (
            <form onSubmit={submit} noValidate className="space-y-4">
              <CampaignFields form={form} />
              {preset.bring.length > 0 && (
                <section aria-labelledby="bring-next" className="rounded-card border border-line p-4">
                  <h2 id="bring-next" className="text-sm font-semibold text-ink">Bring in next</h2>
                  <p className="mt-0.5 text-xs text-muted">After you create it, add this feedback in the Knowledge Vault so the analysis has evidence to read.</p>
                  <ul className="mt-3 flex flex-wrap gap-2" aria-label="Feedback to bring in">
                    {preset.bring.map((b) => <li key={b} className="rounded-full bg-inner px-3 py-1 text-xs text-ink">{b}</li>)}
                  </ul>
                </section>
              )}
              {/* Pinned to the bottom of the popup, so the main action is always in view however long the form is. */}
              <div className="sticky bottom-[-1.5rem] -mx-6 -mb-6 flex items-center justify-between border-t border-line bg-card px-6 py-4">
                <Button type="button" variant="ghost" disabled={create.isPending} onClick={back}>Back</Button>
                <Button type="submit" loading={create.isPending}>{preset.sample ? 'Create with sample data and open the dashboard' : 'Create campaign and open the Vault'}</Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
