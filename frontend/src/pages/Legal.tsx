import { useEffect } from 'react'
import { Link } from 'react-router'
import { ISSUES_URL, LEGAL_UPDATED, PRIVACY, TERMS, type LegalSection } from '@/content/legal'

function Document({ title, intro, sections, other }: { title: string; intro: string; sections: LegalSection[]; other: { to: string; label: string } }) {
  useEffect(() => {
    const previous = document.title
    document.title = `${title} · Synapsed`
    return () => { document.title = previous }
  }, [title])
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{title}</h1>
      <p className="mt-2 text-sm text-muted">Last updated {LEGAL_UPDATED}</p>
      <p className="mt-6 text-base text-ink">{intro}</p>
      <nav aria-label="On this page" className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {sections.map((s) => <a key={s.id} href={`#${s.id}`} className="text-accent hover:underline">{s.title}</a>)}
      </nav>
      <div className="mt-8 space-y-8">
        {sections.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-20">
            <h2 className="text-lg font-semibold text-ink">{s.title}</h2>
            <div className="mt-2 space-y-2 text-sm leading-relaxed text-ink [&_code]:rounded [&_code]:bg-inner [&_code]:px-1">{s.body}</div>
          </section>
        ))}
      </div>
      <p className="mt-10 border-t border-line pt-4 text-sm text-muted">
        See also the <Link to={other.to} className="text-accent hover:underline">{other.label}</Link>. Questions: <a href={ISSUES_URL} className="text-accent hover:underline">open an issue</a>.
      </p>
    </article>
  )
}

export function Privacy() {
  return <Document title="Privacy policy" intro="Synapsed is a product-discovery tool. You upload customer research (interviews, surveys, support tickets, documents, audio), and Synapsed finds the problems in it and helps you plan what to build. This page says what it stores, who handles it, and how to remove it." sections={PRIVACY} other={{ to: '/terms', label: 'terms of use' }} />
}

export function Terms() {
  return <Document title="Terms of use" intro="These terms cover using Synapsed. By creating an account you agree to them." sections={TERMS} other={{ to: '/privacy', label: 'privacy policy' }} />
}
