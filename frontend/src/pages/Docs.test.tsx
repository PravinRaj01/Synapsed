import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { DOC_GROUPS, DOC_PAGES, neighbours, searchDocs } from '@/content/docs'
import Docs from './Docs'

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function show(path: string) {
  window.scrollTo = (() => {}) as typeof window.scrollTo
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/docs" element={<><Docs /><Where /></>} />
        <Route path="/docs/:slug" element={<><Docs /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('the docs content', () => {
  it('has unique page addresses, and no group holds more than seven pages', () => {
    const slugs = DOC_PAGES.map((p) => p.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const g of DOC_GROUPS) expect(g.pages.length).toBeLessThanOrEqual(7)
    for (const p of DOC_PAGES) {
      expect(p.summary.length).toBeGreaterThan(10)
      expect(p.sections.length).toBeGreaterThan(0)
      expect(new Set(p.sections.map((s) => s.id)).size).toBe(p.sections.length)
    }
  })

  it('links only to pages that exist, and every page renders', () => {
    const known = new Set(DOC_PAGES.map((p) => p.slug))
    for (const page of DOC_PAGES) {
      const { unmount, container } = render(<MemoryRouter initialEntries={[`/docs/${page.slug}`]}><Routes><Route path="/docs/:slug" element={<Docs />} /></Routes></MemoryRouter>)
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(page.title)
      for (const a of container.querySelectorAll('article a[href^="/docs/"]')) expect(known, `${page.slug} links to ${a.getAttribute('href')}`).toContain(a.getAttribute('href')!.replace('/docs/', ''))
      unmount()
    }
  })
})

describe('finding your way', () => {
  it('lists every group on the overview, each with its pages', () => {
    show('/docs')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Documentation')
    for (const g of DOC_GROUPS) {
      const region = document.getElementById(`overview-${g.id}`)!.closest('section')! // the contents column has a region of the same name
      for (const p of g.pages) expect(within(region).getByRole('link', { name: p.title })).toHaveAttribute('href', `/docs/${p.slug}`)
    }
  })

  it('shows a page with its sections, an outline of them, and where you are in the contents', () => {
    show('/docs/how-scores-work')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('How scores work')
    const outline = screen.getByRole('navigation', { name: 'On this page' })
    expect(within(outline).getByRole('link', { name: 'Business impact' })).toHaveAttribute('href', '#impact')
    expect(within(screen.getByRole('navigation', { name: 'Docs contents' })).getByRole('link', { name: 'How scores work' })).toHaveAttribute('aria-current', 'page')
  })

  it('moves to the next and previous page in reading order', async () => {
    const user = show('/docs/what-is-synapsed')
    const nav = screen.getByRole('navigation', { name: 'Previous and next' })
    expect(within(nav).queryByRole('link', { name: /Previous/ })).not.toBeInTheDocument() // the first page has none
    await user.click(within(nav).getByRole('link', { name: /Next/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/docs/first-campaign')
    expect(neighbours(DOC_PAGES[1]).previous).toBe(DOC_PAGES[0])
    expect(neighbours(DOC_PAGES[DOC_PAGES.length - 1]).next).toBeNull()
  })

  it('sends an address it does not know to the overview', () => {
    show('/docs/not-a-page')
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/docs$/)
  })

  it('searches titles, summaries and section names, and says so when nothing matches', async () => {
    expect(searchDocs('')).toEqual([])
    expect(searchDocs('invite').map((p) => p.slug)).toContain('roles-and-members')
    const user = show('/docs')
    await user.type(screen.getByRole('searchbox', { name: 'Search the docs' }), 'forecast')
    const results = await screen.findByRole('list', { name: 'Search results' })
    expect(within(results).getByRole('link', { name: /Scenario/ })).toHaveAttribute('href', '/docs/scenario')
    await user.clear(screen.getByRole('searchbox'))
    await user.type(screen.getByRole('searchbox'), 'zzzz')
    expect(await screen.findByRole('status')).toHaveTextContent(/Nothing matches/)
  })

  it('offers a select to browse on a phone', async () => {
    const user = show('/docs/scenario')
    const select = screen.getByRole('combobox', { name: 'Browse the docs' })
    expect(select).toHaveValue('scenario')
    await user.selectOptions(select, 'personas')
    expect(screen.getByTestId('where')).toHaveTextContent('/docs/personas')
  })

  it('lands on the section a link names, instead of the top of the page', () => {
    const seen: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.id) }
    try {
      show('/docs/how-scores-work#impact')
      expect(seen).toEqual(['impact'])
      expect(screen.getByRole('heading', { name: 'Business impact' })).toBeInTheDocument()
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })
})
