import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { EMPTY_SETUP, setupSchema, type SetupValues } from '@/lib/onboarding'
import { templateSegments, type CampaignTemplate } from '@/lib/templates'
import { useActiveWorkspaceId, useCreateSetup } from '@/lib/workspaces'
import { zodResolver } from '@/lib/zodResolver'
import { useNewCampaign } from '@/stores/newCampaign'
import { CampaignFields } from './CampaignFields'
import { TemplateGallery } from './TemplateGallery'

/**
 * The New campaign popup. Step one is a template for the kind of product; step two is its name, goal and customer
 * segments, filled in from the template and open to change. The sample template loads the demo data as well.
 */
export function NewCampaignDialog() {
  const { open, hide } = useNewCampaign()
  const navigate = useNavigate()
  const workspaceId = useActiveWorkspaceId()
  const create = useCreateSetup()
  const [template, setTemplate] = useState<CampaignTemplate | null>(null)
  const form = useForm<SetupValues>({ resolver: zodResolver(setupSchema(false)), defaultValues: EMPTY_SETUP })

  // Each time it opens it starts again at the templates.
  useEffect(() => {
    if (open) {
      setTemplate(null)
      form.reset(EMPTY_SETUP)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `form` is a new object each render; only opening matters
  }, [open])

  function choose(next: CampaignTemplate) {
    setTemplate(next)
    form.reset({ ...EMPTY_SETUP, campaign: { name: next.name, goal: next.goal, segments: templateSegments(next) } })
  }

  const submit = form.handleSubmit(async (values) => {
    if (!template) return
    try {
      const result = await create.mutateAsync({ values, workspaceId, withDemo: template.sample })
      if (result.demoError) toast.error(`Your campaign is ready, but the sample data did not load: ${result.demoError}`)
      else if (result.demoLoaded) toast.success('Sample data loaded. Have a look around.')
      else toast.success('Campaign created. Add your first sources.')
      hide()
      navigate(template.sample ? '/dashboard' : '/vault')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    }
  })

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && !create.isPending && hide()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} className="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-lg font-semibold text-ink">{template ? 'Name your campaign' : 'Start a campaign'}</Dialog.Title>
              <p className="mt-0.5 text-xs text-muted">
                {template ? `From the ${template.title} template. Change anything you like.` : 'Pick the kind of product you are researching. It sets up the customer groups for you, and you can change them next.'}
              </p>
            </div>
            <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
              <X className="size-5" aria-hidden />
            </Dialog.Close>
          </div>

          {!template ? (
            <TemplateGallery onPick={choose} />
          ) : (
            <form onSubmit={submit} noValidate className="space-y-5">
              <CampaignFields form={form} />
              {template.sample && <p className="rounded-inner bg-accent-tint px-4 py-3 text-sm text-ink">This also loads about forty invented, already-analysed sources so there is something to explore. Nothing is uploaded.</p>}
              <div className="flex items-center justify-between">
                <Button type="button" variant="ghost" disabled={create.isPending} onClick={() => setTemplate(null)}>Back</Button>
                <Button type="submit" loading={create.isPending}>{template.sample ? 'Create with sample data' : 'Create campaign'}</Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
