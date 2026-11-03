import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router'
import { describe, expect, it } from 'vitest'
import { ALL_SECTIONS } from '@/lib/nav'
import { SectionIndex, ViewRoute } from './SectionRoutes'

const section = (id: string) => ALL_SECTIONS.find((s) => s.id === id)!

function Page({ name }: { name: string }) {
  const { view } = useParams()
  const { pathname, search } = useLocation()
  return <p data-testid="page">{`${name}:${view}|${pathname}${search}`}</p>
}

function at(url: string) {
  cleanup() // several addresses are tried in one test
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        {['vault', 'roadmap', 'laboratory', 'settings'].map((id) => (
          <Route key={id} path={`/${id}`} element={<SectionIndex section={section(id)} />} />
        ))}
        {['vault', 'roadmap', 'laboratory', 'settings'].map((id) => (
          <Route key={`${id}-view`} path={`/${id}/:view`} element={<ViewRoute section={section(id)}><Page name={id} /></ViewRoute>} />
        ))}
      </Routes>
    </MemoryRouter>,
  )
  return screen.getByTestId('page').textContent
}

describe('section routes', () => {
  it('sends a bare section address to its first sub-page', () => {
    expect(at('/roadmap')).toBe('roadmap:problem-space|/roadmap/problem-space')
  })

  it('shows a sub-page from its address', () => {
    expect(at('/roadmap/board')).toBe('roadmap:board|/roadmap/board')
    expect(at('/laboratory/scenario')).toBe('laboratory:scenario|/laboratory/scenario')
  })

  it('sends an old ?tab= link to the sub-page that replaced the tab', () => {
    expect(at('/roadmap?tab=insights')).toBe('roadmap:insights|/roadmap/insights')
    expect(at('/laboratory?tab=scenario')).toBe('laboratory:scenario|/laboratory/scenario')
    expect(at('/settings?tab=campaign')).toBe('settings:campaign|/settings/campaign')
  })

  it('sends the Atlassian callback to Integrations with its result still in the address', () => {
    expect(at('/settings?jira=connected&workspace=w1')).toBe('settings:integrations|/settings/integrations?jira=connected&workspace=w1')
  })

  it('shows the pain points page, which sits under Problem space without an entry of its own', () => {
    expect(at('/roadmap/pain-points?theme=t1')).toBe('roadmap:pain-points|/roadmap/pain-points?theme=t1')
  })

  it('does not show a sub-page the section does not have, and lands on the section instead', () => {
    expect(at('/roadmap/nonsense')).toBe('roadmap:problem-space|/roadmap/problem-space')
    expect(at('/settings/jira')).toBe('settings:workspace|/settings/workspace')
  })
})
