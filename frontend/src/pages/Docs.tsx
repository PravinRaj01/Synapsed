import { ArrowLeft, ArrowRight, Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { ISSUES_URL } from '@/content/legal'
import { DOC_GROUPS, groupOf, neighbours, pageBySlug, searchDocs } from '@/content/docs'
import type { DocPage } from '@/content/docs/types'
import { cn } from '@/lib/cn'
import { useScrollToHash } from '@/lib/useScrollToHash'

function useTitle(title: string) {
  useEffect(() => {
    const previous = document.title
    document.title = `${title} · Synapsed`
    return () => { document.title = previous }
  }, [title])
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId()
  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">Search the docs</label>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search the docs"
        className="h-10 w-full rounded-full border border-line bg-card pr-3 pl-9 text-sm text-ink outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-accent"
      />
    </div>
  )
}

function Results({ query, current }: { query: string; current?: string }) {
  const found = searchDocs(query)
  if (found.length === 0) return <p role="status" className="px-1 py-3 text-sm text-muted">Nothing matches &ldquo;{query.trim()}&rdquo;. Try a shorter word.</p>
  return (
    <ul aria-label="Search results" className="space-y-1">
      {found.map((p) => (
        <li key={p.slug}>
          <Link to={`/docs/${p.slug}`} aria-current={p.slug === current ? 'page' : undefined} className="block rounded-inner px-3 py-2 hover:bg-inner">
            <span className="block text-sm font-medium text-ink">{p.title}</span>
            <span className="block text-xs text-muted">{p.summary}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** The grouped list of pages. The current page is marked; each group is one region with a heading. */
function Contents({ current }: { current?: string }) {
  return (
    <nav aria-label="Docs contents" className="space-y-5">
      {DOC_GROUPS.map((g) => (
        <section key={g.id} aria-labelledby={`docs-${g.id}`}>
          <h2 id={`docs-${g.id}`} className="px-3 text-xs font-semibold tracking-wide text-muted uppercase">{g.title}</h2>
          <ul className="mt-1 space-y-0.5">
            {g.pages.map((p) => (
              <li key={p.slug}>
                <Link
                  to={`/docs/${p.slug}`}
                  aria-current={p.slug === current ? 'page' : undefined}
                  className={cn('block rounded-lg px-3 py-1.5 text-sm transition-colors', p.slug === current ? 'bg-ink font-medium text-ink-contrast' : 'text-muted hover:bg-inner hover:text-ink')}
                >
                  {p.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

/** On a phone the contents are one select, so they do not push the article down the screen. */
function PagePicker({ current }: { current?: string }) {
  const navigate = useNavigate()
  const id = useId()
  return (
    <div className="lg:hidden">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">Browse the docs</label>
      <select
        id={id}
        value={current ?? ''}
        onChange={(e) => navigate(e.target.value ? `/docs/${e.target.value}` : '/docs')}
        className="h-10 w-full rounded-full border border-line bg-card px-3 text-sm text-ink"
      >
        <option value="">Overview</option>
        {DOC_GROUPS.map((g) => (
          <optgroup key={g.id} label={g.title}>
            {g.pages.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

function Sidebar({ current }: { current?: string }) {
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0
  return (
    <div className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pr-2">
      <SearchBox value={query} onChange={setQuery} />
      <PagePicker current={current} />
      {searching ? <Results query={query} current={current} /> : <div className="hidden lg:block"><Contents current={current} /></div>}
    </div>
  )
}

function Overview() {
  useTitle('Documentation')
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Documentation</h1>
      <p className="mt-2 max-w-2xl text-base text-muted">How Synapsed works, from your first upload to a roadmap you can defend. New here? Start with <Link to="/docs/first-campaign" className="font-medium text-accent hover:underline">Your first campaign</Link>.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {DOC_GROUPS.map((g) => (
          <section key={g.id} aria-labelledby={`overview-${g.id}`} className="rounded-card border border-line bg-card p-5 shadow-card">
            <h2 id={`overview-${g.id}`} className="text-base font-semibold text-ink">{g.title}</h2>
            <p className="mt-1 text-sm text-muted">{g.blurb}</p>
            <ul className="mt-3 space-y-1.5 text-sm">
              {g.pages.map((p) => (
                <li key={p.slug}><Link to={`/docs/${p.slug}`} className="text-accent hover:underline">{p.title}</Link></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}

function OnThisPage({ page }: { page: DocPage }) {
  return (
    <nav aria-label="On this page" className="hidden xl:block">
      <div className="sticky top-20">
        <p className="text-xs font-semibold tracking-wide text-muted uppercase">On this page</p>
        <ul className="mt-2 space-y-1.5 border-l border-line pl-3 text-sm">
          {page.sections.map((s) => (
            <li key={s.id}><a href={`#${s.id}`} className="text-muted hover:text-ink">{s.title}</a></li>
          ))}
        </ul>
      </div>
    </nav>
  )
}

function Article({ page }: { page: DocPage }) {
  useTitle(page.title)
  const group = groupOf(page)
  const { previous, next } = neighbours(page)
  const { hash } = useLocation()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a new page opens, not when the hash changes
  useEffect(() => { if (!hash) window.scrollTo?.(0, 0) }, [page.slug])
  useScrollToHash(true, page.slug) // a link to one section (#impact) lands on it
  return (
    <article>
      <p className="text-xs font-medium tracking-wide text-accent uppercase">{group.title}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{page.title}</h1>
      <p className="mt-2 text-base text-muted">{page.summary}</p>
      <div className="mt-8 space-y-8">
        {page.sections.map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="scroll-mt-20">
            <h2 id={`${s.id}-title`} className="text-lg font-semibold text-ink">{s.title}</h2>
            <div className="mt-2 text-sm leading-relaxed text-ink [&_code]:rounded [&_code]:bg-inner [&_code]:px-1">{s.body}</div>
          </section>
        ))}
      </div>
      <nav aria-label="Previous and next" className="mt-12 grid gap-3 border-t border-line pt-6 sm:grid-cols-2">
        {previous ? (
          <Link to={`/docs/${previous.slug}`} rel="prev" className="rounded-card border border-line bg-card p-4 hover:bg-inner">
            <span className="flex items-center gap-1 text-xs text-muted"><ArrowLeft className="size-3.5" aria-hidden /> Previous</span>
            <span className="mt-1 block text-sm font-medium text-ink">{previous.title}</span>
          </Link>
        ) : <span />}
        {next && (
          <Link to={`/docs/${next.slug}`} rel="next" className="rounded-card border border-line bg-card p-4 text-right hover:bg-inner sm:col-start-2">
            <span className="flex items-center justify-end gap-1 text-xs text-muted">Next <ArrowRight className="size-3.5" aria-hidden /></span>
            <span className="mt-1 block text-sm font-medium text-ink">{next.title}</span>
          </Link>
        )}
      </nav>
      <p className="mt-6 text-sm text-muted">Something unclear or missing? <a href={ISSUES_URL} className="text-accent hover:underline">Open an issue</a>.</p>
    </article>
  )
}

/** The documentation: grouped pages with a search, an outline of the page, and previous and next links. Readable signed out. */
export default function Docs() {
  const { slug } = useParams()
  const page = pageBySlug(slug)
  if (slug && !page) return <Navigate to="/docs" replace />
  return (
    <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_13rem]">
      <aside aria-label="Docs navigation"><Sidebar current={page?.slug} /></aside>
      <div className="min-w-0 max-w-3xl">{page ? <Article page={page} /> : <Overview />}</div>
      {page && <OnThisPage page={page} />}
    </div>
  )
}

