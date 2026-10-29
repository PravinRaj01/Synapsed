import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SharedDashboard } from '@/lib/shares'
import { DashboardSnapshot } from './DashboardSnapshot'

const spec = { type: 'bar', x: 'theme', y: 'insights', split_by: null, filters: [], limit: 12, title: null, since: null, until: null, resources: [] }
const layout = (x: number, y: number) => ({ x, y, w: 6, h: 6 })
const DATA = {
  campaign: 'Q3 Launch',
  generated_at: '2026-10-30T10:00:00Z',
  page: { filters: [{ field: 'segment', values: ['Enterprise'] }], since: null, until: null },
  left_out: 1,
  tiles: [
    { id: 'b', kind: 'chart', title: 'Second by position', prompt: null, layout: layout(6, 0), spec, result: { x: ['A'], series: [{ name: 'Insights', values: [2] }], measure: 'Insights' } },
    { id: 'a', kind: 'chart', title: 'First by position', prompt: 'which themes', layout: layout(0, 0), spec, result: { x: ['A'], series: [{ name: 'Insights', values: [4] }], measure: 'Insights' } },
    { id: 'n', kind: 'chart', title: 'No match', prompt: null, layout: layout(0, 6), spec: null, result: null },
    { id: 'e', kind: 'chart', title: 'All zero', prompt: null, layout: layout(6, 6), spec, result: { x: ['A'], series: [{ name: 'Insights', values: [0] }], measure: 'Insights' } },
    { id: 'm', kind: 'matrix', title: null, prompt: null, layout: layout(0, 12), matrix: { impact_line: 50, frequency_line: 3, points: [], quadrants: [] } },
  ],
} as unknown as SharedDashboard

describe('a frozen dashboard', () => {
  it('names the campaign, the filters it was shared with and what was left out', () => {
    render(<DashboardSnapshot data={DATA} wide />)
    expect(screen.getByRole('heading', { name: 'Q3 Launch' })).toBeInTheDocument()
    expect(screen.getByText('Filtered to segment Enterprise.')).toBeInTheDocument()
    expect(screen.getByText(/A forecast chart is not included/)).toBeInTheDocument()
  })

  it('shows every chart in the order they were arranged, with what was asked for', () => {
    render(<DashboardSnapshot data={DATA} wide />)
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(titles).toEqual(['First by position', 'Second by position', 'No match', 'All zero', 'Opportunity matrix'])
    expect(screen.getByText(/Asked for: “which themes”/)).toBeInTheDocument()
  })

  it('places the charts on the grid on a wide screen and stacks them otherwise', () => {
    const { container, rerender } = render(<DashboardSnapshot data={DATA} wide />)
    const first = screen.getByRole('region', { name: 'First by position' }).parentElement!
    expect(first.style.gridColumn).toBe('1 / span 6')
    expect(first.style.gridRow).toBe('1 / span 6')
    expect(screen.getByRole('region', { name: 'Second by position' }).parentElement!.style.gridColumn).toBe('7 / span 6')
    rerender(<DashboardSnapshot data={DATA} wide stack />)
    expect(container.querySelector('[style*="grid-column"]')).toBeNull()
    rerender(<DashboardSnapshot data={DATA} wide={false} />)
    expect(container.querySelector('[style*="grid-column"]')).toBeNull()
  })

  it('says why a chart is empty instead of drawing nothing', () => {
    render(<DashboardSnapshot data={DATA} wide />)
    expect(within(screen.getByRole('region', { name: 'No match' })).getByText(/No data matched the filters/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'All zero' })).getByText(/Nothing to chart for this view/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Opportunity matrix' })).getByText(/There were no themes to place/)).toBeInTheDocument()
  })

  it('marks the header and each chart as a block for the PDF', () => {
    const { container } = render(<DashboardSnapshot data={DATA} wide stack />)
    expect(container.querySelectorAll('[data-pdf-block]')).toHaveLength(1 + DATA.tiles.length)
  })

  it('says so when there are no charts and no filters', () => {
    render(<DashboardSnapshot data={{ ...DATA, tiles: [], left_out: 0, page: { filters: [], since: null, until: null } } as SharedDashboard} wide />)
    expect(screen.getByText(/There were no charts on this dashboard/)).toBeInTheDocument()
    expect(screen.getByText(/with no page filters/)).toBeInTheDocument()
  })
})
