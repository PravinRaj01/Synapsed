import { ANALYSE } from './analyse'
import { DECIDE, EXPERIMENT } from './decide'
import { COLLECT, START } from './start'
import { TEAM } from './team'
import type { DocGroup, DocPage } from './types'

/** The docs, in reading order. A group holds seven pages or fewer. */
export const DOC_GROUPS: DocGroup[] = [START, COLLECT, ANALYSE, DECIDE, EXPERIMENT, TEAM]

export const DOC_PAGES: DocPage[] = DOC_GROUPS.flatMap((g) => g.pages)

export const pageBySlug = (slug: string | undefined) => DOC_PAGES.find((p) => p.slug === slug)
export const groupOf = (page: DocPage) => DOC_GROUPS.find((g) => g.pages.includes(page))!

/** The pages before and after this one in reading order (across groups). */
export function neighbours(page: DocPage): { previous: DocPage | null; next: DocPage | null } {
  const i = DOC_PAGES.indexOf(page)
  return { previous: DOC_PAGES[i - 1] ?? null, next: DOC_PAGES[i + 1] ?? null }
}

/** Pages whose title, summary or section titles contain every word typed. An empty search finds nothing, not everything. */
export function searchDocs(query: string): DocPage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return DOC_PAGES.filter((p) => {
    const text = [p.title, p.summary, ...p.sections.map((s) => s.title)].join(' ').toLowerCase()
    return words.every((w) => text.includes(w))
  })
}
