import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { HeroPreview } from '@/components/landing/HeroPreview'
import { PreviewFrame } from '@/components/landing/PreviewFrame'
import { HeroMark } from '@/components/public/HeroMark'
import { ClusterDemo } from '@/components/ui/ClusterDemo'
import { ArrowRight, FileText, Layers, Lock, MapIcon, Quote, ScanSearch, Send, ShieldCheck, Sparkles } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { buttonVariants } from '@/components/ui/buttonVariants'
import { useSession } from '@/lib/session'
import markInverse from '@/assets/brand/logo-mark-inverse.svg'
import glyphWhite from '@/assets/brand/logo-glyph-white.svg'

const STEPS = [
  { icon: FileText, title: 'Add what customers said', text: 'Upload interviews, support tickets, surveys, PDFs, audio or web pages. Names, emails and phone numbers are removed before anything is analysed.' },
  { icon: ScanSearch, title: 'Find the real problems', text: 'Synapsed pulls out each pain point with the customer’s own words, checks every quote against the source, and groups them into themes weighted by who said it.' },
  { icon: MapIcon, title: 'Decide what comes first', text: 'Themes become roadmap cards scored by impact, confidence and ease, sorted into Now, Next and Later, and written as work on your own product.' },
  { icon: Send, title: 'Hand it to your team', text: 'Write a PRD from the evidence in one click, download it, or send it to your own Jira or Notion.' },
] as const

const WORDS = [
  { term: 'Pain point', text: 'One problem or request a customer mentions, pulled out of an interview, ticket or survey with their own words.' },
  { term: 'Theme', text: 'A recurring problem. Pain points from different customers that say the same thing are grouped under one name, such as “Report exports time out”, so you see the big problems instead of a pile of quotes.' },
  { term: 'Business impact', text: 'How a theme ranks: how many customers raise it, how severe it is, and how much their customer group counts for your business.' },
] as const

const FEATURES = [
  { id: 'report', title: 'A report that shows its work', text: 'Every theme is ranked by customer weight times severity and split by customer segment. In the app, each one opens to the exact quotes and the source they came from.', image: 'problem-space', label: 'The problem space report, with example data', height: 960, cta: 'Rank my own feedback', load: () => import('@/components/landing/ProblemPreview') },
  { id: 'insights', title: 'A dashboard you arrange yourself', text: 'Ask for a chart in plain words, filter every chart at once, click a bar to filter the others, drag and resize the tiles, and open any chart full screen. Your layout is saved for the whole team.', image: 'insights', label: 'Two charts from the Insights Studio, with example data', height: 420, cta: 'Build my own dashboard', load: () => import('@/components/landing/InsightsPreview') },
  { id: 'builder', title: 'Build your own analysis workflow', text: 'On a whole-page canvas, join steps together: choose which sources to look at, narrow them, analyse them, then see the ranked themes, a chart, the roadmap, a forecast or a what-if right inside each step.', image: 'builder', label: 'The workflow builder running the starter workflow, with example data', height: 700, cta: 'Build my own workflow', load: () => import('@/components/landing/BuilderPreview') },
  { id: 'board', title: 'A board your team can act on', text: 'Drag cards between Now, Next and Later, edit the scores, and open a card to write its PRD. Personas for each customer group sit beside it.', image: 'board', label: 'The roadmap board, with example data', height: 380, cta: 'Plan my own roadmap', load: () => import('@/components/landing/BoardPreview') },
  { id: 'executive', title: 'A page your stakeholders can read', text: 'Health, the numbers, the top themes, who is affected and the plan, on one page you can print, save as a PDF or share by a link that expires.', image: 'dashboard', label: 'The executive report, with example data', height: 1400, cta: 'Make my own report', load: () => import('@/components/landing/ReportPreview') },
] as const

const MORE = [
  { icon: Sparkles, title: 'Chat with your research', text: 'Ask a question and get an answer built only from your sources, with clickable footnotes. If the evidence is not there, it says so.' },
  { icon: Layers, title: 'Laboratory', text: 'Besides the workflow builder: forecast where a theme is heading, and test what-if scenarios on customer weights and trends.' },
  { icon: Quote, title: 'Evidence on every claim', text: 'Quotes are checked to exist in the source text, so a decision always points back to something a customer really said.' },
] as const

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion()
  return (
    <motion.div className={className} initial={reduced ? false : { opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={{ duration: 0.4 }}>
      {children}
    </motion.div>
  )
}

/** The hero screenshot: starts tilted back and settles flat as it scrolls into view. Flat when motion is reduced. */
function TiltShot() {
  const reduced = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'center center'] })
  const rotateX = useTransform(scrollYProgress, [0, 1], [14, 0])
  const scale = useTransform(scrollYProgress, [0, 1], [0.94, 1])
  return (
    <div ref={ref} className="relative mt-12 [perspective:1400px]">
      <div aria-hidden className="absolute inset-x-[8%] -bottom-6 h-28 rounded-full" style={{ background: 'radial-gradient(closest-side, color-mix(in srgb, var(--accent-from) 30%, transparent), transparent)' }} />
      <motion.div style={reduced ? undefined : { rotateX, scale, transformOrigin: '50% 100%' }} className="relative">
        <div className="mx-auto w-full max-w-5xl rounded-card border border-line bg-page p-3 shadow-lift sm:p-4"><HeroPreview /></div>
      </motion.div>
    </div>
  )
}

/** The public home page: what Synapsed is, how it works, and what happens to your data. Also the home page Google sign-in points to. */
export default function Landing() {
  const { data: user } = useSession()
  const { hash } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])

  return (
    <>
      <section className="relative mx-auto max-w-6xl px-4 pt-14 pb-10 sm:px-6 sm:pt-20">
        <div aria-hidden className="hero-backdrop pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem]" />
        <div className="mx-auto max-w-3xl text-center">
          <HeroMark />
          <p className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-3 py-1 text-xs font-medium text-accent">
            <Sparkles className="size-3.5" aria-hidden /> Product discovery, backed by evidence
          </p>
          <h1 className="mt-5 text-4xl font-semibold tracking-tight text-ink sm:text-6xl">From a pile of customer feedback to <span className="text-accent-gradient">a roadmap you can defend.</span></h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-muted sm:text-lg">
            Synapsed reads your interviews, tickets and surveys, finds what customers struggle with, and ranks it by impact, with the customer&apos;s own words behind every decision.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link to={user ? '/dashboard' : '/signup'} className={buttonVariants({ size: 'lg', variant: 'accent' })}>
              {user ? 'Open your dashboard' : 'Get started free'} <ArrowRight className="size-4" aria-hidden />
            </Link>
            <Link to={{ pathname: '/', hash: '#how' }} className={buttonVariants({ size: 'lg', variant: 'secondary' })}>See how it works</Link>
          </div>
          <p className="mt-3 text-xs text-muted">Sign in with email or Google. Try it with the built-in demo data.</p>
        </div>
        <TiltShot />
      </section>

      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-14 sm:px-6">
        <h2 className="text-center text-2xl font-semibold tracking-tight text-ink sm:text-3xl">How it works</h2>
        <div className="relative">
          <motion.span aria-hidden className="absolute top-[2.15rem] right-[12%] left-[12%] hidden h-px origin-left bg-accent/40 lg:block" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true, margin: '-60px' }} transition={{ duration: 1.2, ease: 'easeOut' }} />
        <ol className="relative mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <Reveal className="h-full rounded-card border border-line bg-card p-5 shadow-card">
                <span className="flex items-center gap-2 text-xs font-medium text-muted">
                  <span className="grid size-8 place-items-center rounded-full bg-accent-tint text-accent"><s.icon className="size-4" aria-hidden /></span>
                  Step {i + 1}
                </span>
                <h3 className="mt-3 text-base font-semibold text-ink">{s.title}</h3>
                <p className="mt-1.5 text-sm text-muted">{s.text}</p>
              </Reveal>
            </li>
          ))}
        </ol>
        </div>
      </section>

      <section aria-labelledby="words" className="mx-auto max-w-6xl px-4 pb-6 sm:px-6">
        <Reveal className="rounded-card border border-line bg-inner p-6 sm:p-8">
          <h2 id="words" className="text-lg font-semibold text-ink">The words, in plain language</h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
            {WORDS.map((w) => (
              <div key={w.term}>
                <dt className="font-medium text-ink">{w.term}</dt>
                <dd className="mt-1 text-muted">{w.text}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-5"><ClusterDemo /></div>
        </Reveal>
      </section>

      <section id="features" className="mx-auto max-w-6xl scroll-mt-20 space-y-20 px-4 py-10 sm:px-6">
        {FEATURES.map((f) => (
          <section key={f.id} id={f.id} aria-labelledby={`${f.id}-title`} className="scroll-mt-20">
            <Reveal className="mx-auto mb-6 max-w-2xl text-center">
              <h2 id={`${f.id}-title`} className="text-2xl font-semibold tracking-tight text-ink">{f.title}</h2>
              <p className="mt-3 text-base text-muted">{f.text}</p>
            </Reveal>
            <PreviewFrame load={f.load} placeholder={`/landing/${f.image}.jpg`} label={f.label} minHeight={f.height} cta={user ? 'Open your dashboard' : f.cta} to={user ? '/dashboard' : '/signup'} />
          </section>
        ))}
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {MORE.map((m) => (
            <Reveal key={m.title} className="rounded-card border border-line bg-card p-5 shadow-card">
              <span className="grid size-9 place-items-center rounded-full bg-accent-tint text-accent"><m.icon className="size-4" aria-hidden /></span>
              <h3 className="mt-3 text-base font-semibold text-ink">{m.title}</h3>
              <p className="mt-1.5 text-sm text-muted">{m.text}</p>
            </Reveal>
          ))}
        </div>
      </section>

      <section id="trust" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-10 sm:px-6">
        <Reveal className="rounded-card border border-line bg-card p-6 shadow-card sm:p-10">
          <div className="grid gap-8 lg:grid-cols-2">
            <div>
              <h2 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-ink"><ShieldCheck className="size-6 text-accent" aria-hidden /> Your research stays yours</h2>
              <p className="mt-3 text-base text-muted">Customer research is sensitive. Synapsed is built so you can see exactly what is kept and who handles it.</p>
            </div>
            <ul className="space-y-3 text-sm text-ink">
              {[
                'Names, emails and phone numbers are replaced with placeholders before text is stored or sent to an AI model.',
                'Each workspace is walled off: the database only returns rows from workspaces you belong to.',
                'Sign in with Google shares only your name, email and picture. Synapsed never reads your Gmail or Drive.',
                'Connect your own Jira or Notion with their own sign-in; tokens are encrypted and you can disconnect at any time.',
                'Delete a campaign or a whole workspace and its files go with it.',
              ].map((t) => (
                <li key={t} className="flex gap-2"><Lock className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />{t}</li>
              ))}
            </ul>
          </div>
          <p className="mt-6 text-sm text-muted">Read the full <Link to="/privacy" className="text-accent hover:underline">privacy policy</Link> and <Link to="/terms" className="text-accent hover:underline">terms</Link>.</p>
        </Reveal>
      </section>

      <section className="mx-auto max-w-6xl px-4 pt-8 pb-20 sm:px-6">
        <Reveal className="relative overflow-hidden rounded-card bg-accent-gradient p-8 text-center text-white shadow-lift sm:p-12">
          <img src={glyphWhite} alt="" aria-hidden className="pointer-events-none absolute -right-10 -bottom-12 w-56 opacity-10 sm:-right-6 sm:w-80" />
          <img src={markInverse} alt="" className="relative mx-auto mb-5 size-14 drop-shadow-lg" />
          <h2 className="relative text-2xl font-semibold tracking-tight sm:text-3xl">See what your customers are really telling you.</h2>
          <p className="relative mx-auto mt-2 max-w-xl text-sm text-white/85">Start with the demo sandbox, or upload your own interviews and tickets.</p>
          <Link to={user ? '/dashboard' : '/signup'} className={`${buttonVariants({ size: 'lg' })} relative mt-6 !bg-white !text-black hover:!bg-white/90`}>
            {user ? 'Open your dashboard' : 'Get started free'}
          </Link>
        </Reveal>
      </section>
    </>
  )
}
