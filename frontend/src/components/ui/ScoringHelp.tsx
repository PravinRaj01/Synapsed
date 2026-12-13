import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, CircleHelp, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ClusterDemo } from './ClusterDemo'

/** A link out of the dialog that also closes it, so it does not stay open over the page it leads to. */
function CloseLink({ to, children, className = 'font-medium text-accent hover:underline' }: { to: string; children: ReactNode; className?: string }) {
  return (
    <Dialog.Close asChild>
      <Link to={to} className={className}>{children}</Link>
    </Dialog.Close>
  )
}

function Explainer({ label, title, guide, children }: { label: string; title: string; /** The docs section with the full explanation. */ guide: string; children: ReactNode }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent">
        <CircleHelp className="size-3.5" aria-hidden /> {label}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed top-1/2 left-1/2 z-50 max-h-[85dvh] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <div className="mb-3 flex items-start justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold text-ink">{title}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink"><X className="size-5" aria-hidden /></Dialog.Close>
          </div>
          <div className="space-y-3 text-sm text-muted">{children}</div>
          <p className="mt-4 border-t border-line pt-4 text-sm">
            <CloseLink to={guide} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
              Read the full guide <ArrowRight className="size-3.5" aria-hidden />
            </CloseLink>
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** How a theme's business impact is worked out, in plain words. */
export function ImpactHelp() {
  return (
    <Explainer label="How this is scored" title="How business impact is worked out" guide="/docs/how-scores-work#impact">
      <p><strong className="text-ink">A theme</strong> is a recurring problem: pain points from different customers that say the same thing, grouped under one name.</p>
      <ClusterDemo />
      <p>Each pain point gets a <strong className="text-ink">severity from 1 to 5</strong> when the analysis reads it (1 is a minor annoyance, 5 blocks their work or risks losing them), and it counts for more when it comes from a customer group you have marked as important.</p>
      <p>A theme's score adds those up: <strong className="text-ink">severity × how much the customer group counts</strong>, for every pain point in the theme. Then the scores are scaled so the strongest theme is <strong className="text-ink">100</strong> and the others are shown against it.</p>
      <p>So a theme rises with more mentions, more severe ones, or ones from more important customers. Changing how much a customer group counts (in <CloseLink to="/settings/campaign#segments">Settings, Customer segments</CloseLink>) updates every score.</p>
      <p><strong className="text-ink">Mentions</strong> is the number of pain points in the theme. <strong className="text-ink">Sources</strong> is how many of your documents they came from. <strong className="text-ink">Severity</strong> is the average, out of 5.</p>
    </Explainer>
  )
}

/** How a roadmap card's ICE score and column are worked out. */
export function IceHelp() {
  return (
    <Explainer label="How cards are scored" title="How roadmap cards are scored" guide="/docs/how-scores-work#ice">
      <p>Each theme gets one card, scored three ways from 1 to 10:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-ink">Impact</strong> is the theme's business impact (out of 100) divided by 10.</li>
        <li><strong className="text-ink">Confidence</strong> grows with how many different sources raised it, how many times, and how closely the quotes agree with each other.</li>
        <li><strong className="text-ink">Ease</strong> is a first estimate from the AI of how small the fix is (10 is a small fix). You can change it.</li>
      </ul>
      <p><strong className="text-ink">ICE</strong> is the three multiplied: from 1 to 1000. Cards are listed highest first.</p>
      <p>New cards go into <strong className="text-ink">Now</strong>, <strong className="text-ink">Next</strong> or <strong className="text-ink">Later</strong> by splitting them into thirds by ICE. After that the columns are yours: the analysis never moves a card, and your changes to ease and column stay.</p>
      <p>Impact and confidence are recalculated after each analysis, and impact also when a customer group's weight changes, so edits to those two do not last.</p>
    </Explainer>
  )
}
