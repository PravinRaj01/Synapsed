import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { ViewTabs } from './ViewTabs'

const tabs = [
  { to: '/a', label: 'First', count: 3 },
  { to: '/b', label: 'Second', count: 1200 },
  { to: '/c', label: 'Third' },
]

function show(current: string) {
  render(<MemoryRouter><ViewTabs label="Views" tabs={tabs} current={current} /></MemoryRouter>)
  return screen.getByRole('navigation', { name: 'Views' })
}

describe('ViewTabs', () => {
  it('links each view, marks the current one, and gives every tab an equal share of the width', () => {
    const nav = show('/b')
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/a', '/b', '/c'])
    expect(links.map((l) => l.getAttribute('aria-current'))).toEqual([null, 'page', null])
    expect(nav.querySelector('ul')).toHaveStyle({ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' })
  })

  it('shows a count when it is known, and none while it is not', () => {
    show('/a')
    expect(screen.getByRole('link', { name: /^First\s*3$/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Second\s*1,200$/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Third' })).toBeInTheDocument()
  })
})
