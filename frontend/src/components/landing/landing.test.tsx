import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The public page must never call the API: a 401 there would send a visitor to /login. Any call at all fails the test.
const calls = vi.hoisted(() => ({ n: 0 }))
vi.mock('@/lib/api', () => {
  const boom = () => {
    calls.n += 1
    throw new Error('the landing page called the API')
  }
  return { api: { GET: boom, POST: boom, PUT: boom, PATCH: boom, DELETE: boom }, unwrap: boom, unwrapEmpty: boom, API_URL: '', setUnauthorizedHandler: boom }
})

import { SAMPLE } from '@/landing/sample'
import { HeroPreview } from './HeroPreview'
import BoardPreview from './BoardPreview'
import BuilderPreview from './BuilderPreview'
import InsightsPreview from './InsightsPreview'
import ProblemPreview from './ProblemPreview'
import ReportPreview from './ReportPreview'

// jsdom has none of these; React Flow and the charts measure their box with them.
class Still {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  calls.n = 0
  vi.stubGlobal('ResizeObserver', Still)
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 })
})
afterEach(() => vi.unstubAllGlobals())

const inRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('the sample', () => {
  it('is Ledgerly, with enough in it to fill every example', () => {
    expect(SAMPLE.campaign).toBe('Ledgerly')
    expect(SAMPLE.themes.length).toBeGreaterThanOrEqual(5)
    expect(SAMPLE.roadmap.map((i) => i.horizon).sort()).toEqual(expect.arrayContaining(['later', 'next', 'now']))
    // the second chart has a version for every theme on the first, and one for everyone
    for (const label of ['', ...SAMPLE.charts.byTheme.result.x]) expect(SAMPLE.charts.bySegment[label]).toBeDefined()
  })
})

describe('the live examples', () => {
  it('the dashboard shows the sample numbers and has no link into the app', () => {
    inRouter(<HeroPreview />)
    expect(screen.getByText('Critical pain points')).toBeInTheDocument()
    expect(screen.getByText(SAMPLE.overview.top_themes[0].label)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('the problem space lists the themes and their rows do not open', async () => {
    inRouter(<ProblemPreview />)
    expect(screen.getAllByText(SAMPLE.themes[0].label).length).toBeGreaterThan(0) // in the table and in the heatmap
    expect(screen.queryByRole('button', { name: new RegExp(SAMPLE.themes[0].label) })).not.toBeInTheDocument()
    expect(document.querySelector('[aria-expanded]')).toBeNull()
  })

  it('the report has no download, print or share, because those need an account', () => {
    inRouter(<ReportPreview />)
    expect(screen.getByText('In numbers')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Download PDF|Print|Share/ })).not.toBeInTheDocument()
  })

  it('the charts draw from the sample', () => {
    inRouter(<InsightsPreview />)
    expect(screen.getByRole('region', { name: 'Sentiment by customer segment' })).toBeInTheDocument()
    expect(screen.getByText('Click a bar to filter the other chart.')).toBeInTheDocument()
  })

  it('the board moves a card on a copy, with the Move to menu', async () => {
    const user = userEvent.setup()
    inRouter(<BoardPreview />)
    const count = (name: string) => Number(screen.getByRole('region', { name: new RegExp(`^${name}:`) }).getAttribute('aria-label')!.match(/(\d+) item/)![1])
    const now = count('Now')
    const later = count('Later')
    await user.click(within(screen.getByRole('region', { name: /^Now:/ })).getAllByRole('button', { name: /^Move / })[0])
    await user.click(await screen.findByRole('menuitem', { name: 'Later' }))
    expect(count('Now')).toBe(now - 1)
    expect(count('Later')).toBe(later + 1)
  })

  it('the builder waits to be run, then reports its progress', async () => {
    vi.useFakeTimers()
    try {
      inRouter(<BuilderPreview active={false} />)
      expect(screen.getByRole('status')).toHaveTextContent('Ready to run')
    } finally {
      vi.useRealTimers()
    }
  })

  it('the builder steps through its five steps once it is on screen', async () => {
    vi.useFakeTimers()
    try {
      const { rerender } = inRouter(<BuilderPreview active={false} />)
      rerender(<MemoryRouter><BuilderPreview active /></MemoryRouter>)
      await act(async () => { await vi.advanceTimersByTimeAsync(900) })
      expect(screen.getByRole('status')).toHaveTextContent('Step 1 of 5')
      for (let i = 0; i < 12; i++) await act(async () => { await vi.advanceTimersByTimeAsync(800) }) // one tick at a time: each step waits for the render before it
      expect(screen.getByRole('status')).toHaveTextContent('All 5 steps done')
    } finally {
      vi.useRealTimers()
    }
  })

  it('none of them called the API', () => {
    expect(calls.n).toBe(0)
  })
})
