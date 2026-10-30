import * as Dialog from '@radix-ui/react-dialog'
import { CircleHelp, X } from 'lucide-react'
import { ClusterDemo } from '@/components/ui/ClusterDemo'
import { KINDS, PALETTE_ORDER } from '@/lib/workflow/registry'

const TERMS: { term: string; text: string }[] = [
  { term: 'Source', text: 'A document you added: an interview, survey, support ticket, review or note.' },
  { term: 'Pain point', text: 'One problem or request a customer mentions. The analysis reads each source and pulls these out.' },
  { term: 'Theme', text: 'A recurring problem. Pain points from different sources that say the same thing are grouped under one name, such as "Report exports time out", so you see the big problems instead of a pile of quotes.' },
  { term: 'Business impact', text: 'How a theme ranks: how many customers raise it, how severe it is, and how much their customer segment counts.' },
  { term: 'Weighted pain points', text: 'The same idea for a chosen set of sources: each pain point counts its severity times how much its customer group counts, added up. The 0 to 100 impact score only exists for the whole campaign.' },
  { term: 'Roadmap', text: 'Product work drafted from the themes, sorted into Now, Next and Later.' },
]

/** A plain-words guide to the builder: how a workflow is put together, what the words mean, what each node does. */
export function HelpDialog({ className }: { className?: string }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger aria-label="How the builder works" title="How the builder works" className={className ?? 'grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-inner hover:text-ink'}>
        <CircleHelp className="size-4" aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed top-1/2 left-1/2 z-50 max-h-[85dvh] w-[min(40rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <div className="mb-4 flex items-start justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold text-ink">How the builder works</Dialog.Title>
            <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink"><X className="size-5" aria-hidden /></Dialog.Close>
          </div>
          <p className="text-sm text-muted">A workflow is a chain. It starts with some of your sources, can narrow them, analyses them, and ends in results: a ranked list of themes, a chart, a roadmap, a forecast. Press Run and every node shows its result.</p>
          <p className="mt-2 text-sm text-muted">Join nodes by dragging from the dot on a node's right edge to the dot on another's left edge (or use "Input from" in a node's settings). Each node takes one input. Click a node to change its settings.</p>

          <h3 className="mt-5 mb-2 text-sm font-semibold text-ink">The words</h3>
          <div className="mb-3"><ClusterDemo /></div>
          <dl className="space-y-2">
            {TERMS.map((t) => (
              <div key={t.term}><dt className="inline text-sm font-medium text-ink">{t.term}. </dt><dd className="inline text-sm text-muted">{t.text}</dd></div>
            ))}
          </dl>

          <h3 className="mt-5 mb-2 text-sm font-semibold text-ink">The nodes</h3>
          <ul className="space-y-2">
            {PALETTE_ORDER.map((type) => {
              const kind = KINDS[type]
              const Icon = kind.icon
              return (
                <li key={type} className="flex items-start gap-2.5 text-sm">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><Icon className="size-3.5" aria-hidden /></span>
                  <span><span className="font-medium text-ink">{kind.label}.</span> <span className="text-muted">{kind.blurb}</span></span>
                </li>
              )
            })}
          </ul>
          <p className="mt-5 text-xs text-muted">Analysing reads sources with an AI model and updates the campaign's themes and roadmap, so it only runs on sources that have not been analysed yet. Roadmap, Forecast and What-if follow the sources that reach them: a forecast and a what-if count only pain points quoted from those sources (rules about sentiment, severity or dates do not apply to them), and the roadmap shows cards for the themes found in them.</p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
