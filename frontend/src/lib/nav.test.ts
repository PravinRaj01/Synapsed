import { describe, expect, it } from 'vitest'
import { ALL_SECTIONS, childFor, childIsCurrent, defaultPath, landingFor, NAV_SECTIONS, sectionFor, SETTINGS_SECTION } from './nav'

const section = (id: string) => ALL_SECTIONS.find((s) => s.id === id)!
const land = (id: string, search = '') => landingFor(section(id), new URLSearchParams(search))

describe('the navigation', () => {
  it('lists the pages in order, with the sub-pages that used to be tabs', () => {
    expect(NAV_SECTIONS.map((s) => s.id)).toEqual(['dashboard', 'vault', 'chat', 'roadmap', 'laboratory'])
    expect(section('roadmap').children!.map((c) => c.slug)).toEqual(['problem-space', 'personas', 'insights', 'board', 'executive-report'])
    expect(section('vault').children).toBeUndefined() // one page: uploads and the list share the same sources
    expect(SETTINGS_SECTION.children!.map((c) => c.slug)).toEqual(['workspace', 'members', 'campaign', 'integrations', 'ai-models', 'notifications'])
  })

  it('keeps the pain points under Problem space instead of giving them an entry', () => {
    const roadmap = section('roadmap')
    expect(childFor(roadmap, 'pain-points')?.slug).toBe('problem-space')
    expect(childFor(roadmap, 'personas')?.slug).toBe('personas')
    expect(childFor(roadmap, 'nonsense')).toBeUndefined()
    expect(childFor(roadmap, undefined)).toBeUndefined()
    const problem = childFor(roadmap, 'problem-space')!
    expect(childIsCurrent(roadmap, problem, '/roadmap/pain-points')).toBe(true)
    expect(childIsCurrent(roadmap, problem, '/roadmap/problem-space')).toBe(true)
    expect(childIsCurrent(roadmap, problem, '/roadmap/personas')).toBe(false)
  })

  it('finds the section an address belongs to', () => {
    expect(sectionFor('/roadmap/board')?.id).toBe('roadmap')
    expect(sectionFor('/roadmap')?.id).toBe('roadmap')
    expect(sectionFor('/settings/integrations')?.id).toBe('settings')
    expect(sectionFor('/roadmapish')).toBeUndefined() // a longer name is not the same section
    expect(sectionFor('/onboarding')).toBeUndefined()
  })

  it('opens a section on its first sub-page', () => {
    expect(defaultPath(section('vault'))).toBe('/vault')
    expect(defaultPath(section('dashboard'))).toBe('/dashboard')
  })
})

describe('where a bare section address and an old ?tab= link land', () => {
  it('goes to the first sub-page when no tab was asked for', () => {
    expect(land('roadmap')).toBe('/roadmap/problem-space')
    expect(land('laboratory')).toBe('/laboratory/builder')
    expect(land('settings')).toBe('/settings/workspace')
    expect(land('vault')).toBe('/vault')
  })

  it('maps each old tab to its sub-page', () => {
    expect(land('roadmap', 'tab=report')).toBe('/roadmap/problem-space')
    expect(land('roadmap', 'tab=insights')).toBe('/roadmap/insights')
    expect(land('roadmap', 'tab=board')).toBe('/roadmap/board')
    expect(land('roadmap', 'tab=personas')).toBe('/roadmap/personas')
    expect(land('laboratory', 'tab=scenario')).toBe('/laboratory/scenario')
    expect(land('settings', 'tab=campaign')).toBe('/settings/campaign')
    expect(land('settings', 'tab=integrations')).toBe('/settings/integrations')
  })

  it('ignores a tab it does not know', () => {
    expect(land('roadmap', 'tab=nonsense')).toBe('/roadmap/problem-space')
    expect(land('vault', 'tab=anything')).toBe('/vault')
  })

  it('sends the return from Atlassian to Integrations and keeps what the callback carries', () => {
    expect(land('settings', 'jira=connected&workspace=w1')).toBe('/settings/integrations?jira=connected&workspace=w1')
    expect(land('settings', 'jira=cancelled')).toBe('/settings/integrations?jira=cancelled')
    expect(land('settings', 'notion=connected&workspace=w1')).toBe('/settings/integrations?notion=connected&workspace=w1')
    expect(land('settings', 'tab=campaign&jira=error')).toBe('/settings/integrations?jira=error') // the callback wins, and the tab is dropped
  })
})
