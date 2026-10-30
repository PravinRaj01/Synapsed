import { motion } from 'motion/react'
import { Check, Sparkles } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { Logo } from '@/components/layout/Logo'
import { Card } from '@/components/ui/Card'

const POINTS = [
  'Every theme links back to the customer’s own words, so every decision has a quote behind it.',
  'Personal details are hidden before anything is analysed.',
  'Nothing is used until you approve it.',
]

/** The split screen around the sign-in, sign-up and reset forms: what you get on the left, the form on the right. */
export function AuthLayout({ children, challengeBox }: { children: ReactNode; challengeBox?: Ref<HTMLDivElement> }) {
  return (
    <div className="grid min-h-dvh bg-canvas lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-accent-gradient p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <Logo inverse className="[&_span]:text-white" />
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <span className="inline-flex items-center gap-2 rounded-full bg-white/20 px-3 py-1 text-xs font-medium">
            <Sparkles className="size-3.5" aria-hidden /> Evidence-backed product discovery
          </span>
          <h2 className="mt-6 text-4xl leading-tight font-semibold tracking-tight">From a pile of feedback to a roadmap you can defend.</h2>
          <ul className="mt-6 max-w-md space-y-3 text-white/90">
            {POINTS.map((p) => (
              <li key={p} className="flex gap-3 text-sm"><Check className="mt-0.5 size-4 shrink-0" aria-hidden />{p}</li>
            ))}
          </ul>
        </motion.div>
        <p className="text-sm text-white/70">Interviews, tickets and surveys in. Prioritised themes, PRDs and a roadmap out.</p>
      </div>

      <div className="flex items-start justify-center p-6 sm:items-center">
        <Card className="w-full max-w-md p-8">
          <Logo className="mb-6 lg:hidden" />
          {children}
          <div ref={challengeBox} className="mt-3 flex justify-center empty:hidden" /> {/* Cloudflare's human check shows here only if it needs a click */}
        </Card>
      </div>
    </div>
  )
}
