import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { DOC_PAGES } from '@/content/docs'
import { SettingsHelp, type SettingsView } from './SettingsHelp'

const VIEWS: SettingsView[] = ['workspace', 'members', 'campaign', 'integrations', 'notifications']

describe('SettingsHelp', () => {
  it.each(VIEWS)('links the %s view to a docs page that exists', (view) => {
    render(<MemoryRouter><SettingsHelp view={view} /></MemoryRouter>)
    const href = screen.getByRole('link', { name: 'Read more in the docs' }).getAttribute('href')!
    expect(DOC_PAGES.map((p) => `/docs/${p.slug}`)).toContain(href)
  })

  it('points Members at the roles page', () => {
    render(<MemoryRouter><SettingsHelp view="members" /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Read more in the docs' })).toHaveAttribute('href', '/docs/roles-and-members')
  })
})
