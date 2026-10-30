import * as Dialog from '@radix-ui/react-dialog'
import { Check, Download, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { StepProgress } from '@/components/campaigns/StepProgress'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { inputClass } from '@/components/ui/Field'
import type { Campaign } from '@/lib/campaigns'
import { downloadCampaignExport, useDeleteCampaign } from '@/lib/settings'

type Step = 'review' | 'copy' | 'confirm'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/**
 * Delete the campaign you are looking at, in a few deliberate steps: what will go, a chance to keep a copy (skipped when
 * there is nothing in it), and typing its name. Owners and PMs only; the server checks that too.
 */
export function DeleteCampaign({ campaign }: { campaign: Campaign }) {
  const navigate = useNavigate()
  const remove = useDeleteCampaign(campaign.id)
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>('review')
  const [copied, setCopied] = useState(false) // a copy was downloaded
  const [saved, setSaved] = useState(false) // "I have saved what I need, or I do not need a copy"
  const [downloading, setDownloading] = useState(false)
  const [typed, setTyped] = useState('')

  const hasData = campaign.resources > 0 || campaign.insights > 0 || campaign.themes > 0
  const steps: Step[] = hasData ? ['review', 'copy', 'confirm'] : ['review', 'confirm']
  const at = steps.indexOf(step)
  const matches = typed.trim() === campaign.name

  // Opening starts again from the first step with nothing carried over.
  useEffect(() => {
    if (open) {
      setStep('review')
      setCopied(false)
      setSaved(false)
      setTyped('')
    }
  }, [open])

  async function download() {
    setDownloading(true)
    try {
      await downloadCampaignExport(campaign.id, campaign.name)
      setCopied(true)
      setSaved(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The copy could not be made. Try again.')
    } finally {
      setDownloading(false)
    }
  }

  async function confirm() {
    try {
      await remove.mutateAsync()
      toast.success(`“${campaign.name}” was deleted.`)
      setOpen(false)
      navigate('/dashboard')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The campaign could not be deleted. Nothing was removed.')
    }
  }

  const TITLE: Record<Step, string> = { review: 'What will be deleted', copy: 'Keep a copy first?', confirm: 'Type the name to delete it' }
  const HELP: Record<Step, string> = {
    review: 'Check what goes with this campaign. Next you can download a copy of its results.',
    copy: 'Download what you may want to keep. Next you type the campaign’s name to confirm.',
    confirm: 'This is the last step. The campaign and everything in it are removed as soon as you confirm.',
  }

  return (
    <Card className="border-negative/40">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><TriangleAlert className="size-4 text-negative" aria-hidden /> Delete this campaign</h2>
      <p className="mt-1 mb-4 text-sm text-muted">
        Removes <strong className="text-ink">{campaign.name}</strong> and everything in it for the whole workspace. It cannot be undone, so you are asked to keep a copy and to confirm first.
      </p>
      <Dialog.Root open={open} onOpenChange={(next) => (next || !remove.isPending) && setOpen(next)}>
        <Dialog.Trigger asChild>
          <Button variant="secondary" size="sm">Delete campaign…</Button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
          <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
            <div className="mb-5 space-y-4">
              <StepProgress step={at + 1} total={steps.length} label="Deletion progress" />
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

            {step === 'review' && (
              <section aria-labelledby="goes-with" className="rounded-card border border-line p-4">
                <h3 id="goes-with" className="text-sm font-semibold text-ink">Everything in “{campaign.name}”</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
                  <li>{plural(campaign.resources, 'source')} and their stored files</li>
                  <li>{plural(campaign.insights, 'pain point')} with their quotes</li>
                  <li>{plural(campaign.themes, 'theme')}, the roadmap and its PRDs</li>
                  <li>Its dashboards and workflows, and every share link, which stop working</li>
                </ul>
                <p className="mt-3 text-sm text-negative">Everyone in this workspace loses it, and it cannot be brought back.</p>
              </section>
            )}

            {step === 'copy' && (
              <div className="space-y-4">
                <section aria-labelledby="copy-results" className="rounded-card border border-line p-4">
                  <h3 id="copy-results" className="text-sm font-semibold text-ink">A copy of the results</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    One JSON file with the themes, every pain point with its quotes, the roadmap and the PRDs. It does not include the full text of your uploaded sources, so keep your own originals.
                  </p>
                  <div className="mt-3 flex items-center gap-3">
                    <Button variant="secondary" size="sm" loading={downloading} onClick={download}>
                      {copied ? <Check className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />} {copied ? 'Download again' : 'Download a copy'}
                    </Button>
                    {copied && <span role="status" className="text-xs text-positive">Downloaded.</span>}
                  </div>
                </section>
                <label className="flex items-start gap-2 rounded-card border border-line p-4 text-sm text-ink">
                  <input type="checkbox" className="mt-0.5" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
                  I have saved what I need, or I do not need a copy.
                </label>
              </div>
            )}

            {step === 'confirm' && (
              <section aria-labelledby="type-name" className="rounded-card border border-negative/40 p-4">
                <h3 id="type-name" className="text-sm font-semibold text-ink">Confirm the campaign</h3>
                <label className="mt-3 block text-sm text-ink">
                  <span className="mb-1.5 block px-1 font-medium">Type <strong>{campaign.name}</strong> to confirm</span>
                  <input className={inputClass} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder={campaign.name} />
                </label>
                <p className="mt-2 px-1 text-xs text-muted">It has to match exactly, including capital letters.</p>
              </section>
            )}

            <div className="mt-6 flex items-center justify-between">
              {at > 0 ? <Button type="button" variant="ghost" disabled={remove.isPending} onClick={() => setStep(steps[at - 1])}>Back</Button> : <Dialog.Close asChild><Button type="button" variant="ghost">Keep the campaign</Button></Dialog.Close>}
              {step === 'review' && <Button type="button" onClick={() => setStep(steps[at + 1])}>Continue</Button>}
              {step === 'copy' && <Button type="button" disabled={!saved} onClick={() => setStep('confirm')}>Continue to the last step</Button>}
              {step === 'confirm' && <Button type="button" variant="danger" disabled={!matches} loading={remove.isPending} onClick={confirm}>Delete campaign and everything in it</Button>}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Card>
  )
}
