import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecutiveReport } from '@/lib/executive'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))
const pdf = vi.hoisted(() => ({ savePdf: vi.fn() }))
vi.mock('@/lib/executive', async (original) => ({ ...(await original<typeof import('@/lib/executive')>()), savePdf: pdf.savePdf }))
const who = vi.hoisted(() => ({ canManage: false }))
vi.mock('@/lib/workspaces', () => ({ useCanManage: () => who.canManage }))
vi.mock('@/components/share/SendToNotion', () => ({ SendToNotion: () => <button type="button">Send to Notion</button> }))
vi.mock('@/components/share/ShareDialog', () => ({ ShareDialog: () => <button type="button">Share</button> }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import ExecutiveReportTab from './ExecutiveReport'

const REPORT: ExecutiveReport = {
  campaign: 'Q3 Launch',
  generated_at: '2026-10-29T10:00:00Z',
  numbers: { sources: 2, insights: 4, themes: 2, critical: 2, feature_requests: 1, segments: 2, roadmap_items: 2 },
  health: { score: 55, label: 'Needs attention', insights: 4, negative: 2, weighted_negative: 1.8, formula: 'The formula text.' },
  summary: 'Customers mostly raised Slow export.',
  top_themes: [
    { id: 't1', label: 'Slow export', color: '#6366f1', frequency: 3, business_impact: 100, sources: 2, quotes: 3, confidence_score: 5, recommendation: 'Fix export', detail: 'Make export fast', horizon: 'now' },
    { id: 't2', label: 'Onboarding gaps', color: '#ec4899', frequency: 1, business_impact: 30, sources: 1, quotes: 1, confidence_score: null, recommendation: null, detail: null, horizon: null },
  ],
  matrix: [
    { id: 'r1', title: 'Fix export', theme: 'Slow export', impact_score: 10, ease_score: 4, ice_score: 200, horizon: 'now', quadrant: 'big_bet' },
    { id: 'r2', title: 'Metric glossary', theme: 'Onboarding gaps', impact_score: 3, ease_score: 6, ice_score: 72, horizon: 'later', quadrant: 'fill_in' },
  ],
  quadrants: [{ key: 'quick_win', label: 'Quick wins' }, { key: 'big_bet', label: 'Big bets' }, { key: 'fill_in', label: 'Fill-ins' }, { key: 'money_pit', label: 'Money pits' }],
  plan: {
    now: [{ id: 'r1', title: 'Fix export', theme: 'Slow export', ice_score: 200, outcome: 'Addresses 3 pain points from 2 sources, 75% of everything customers raised.' }],
    next: [],
    later: [{ id: 'r2', title: 'Metric glossary', theme: 'Onboarding gaps', ice_score: 72, outcome: 'Addresses 1 pain point from 1 source, 25% of everything customers raised.' }],
  },
  personas: [],
}

function setup(report: ExecutiveReport = REPORT) {
  http.GET.mockResolvedValue({ data: report })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExecutiveReportTab campaignId="c1" /></QueryClientProvider>)
  return userEvent.setup()
}

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
  pdf.savePdf.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  who.canManage = false
})

describe('the executive report', () => {
  it('does not offer sharing to someone who cannot manage', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Q3 Launch' })
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument()
  })

  it('offers sharing to owners and product managers', async () => {
    who.canManage = true
    setup()
    expect(await screen.findByRole('button', { name: 'Share' })).toBeInTheDocument()
  })

  it('has no Refresh for someone who cannot manage', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Q3 Launch' })
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument()
  })

  it('refreshes the whole report and shows the new summary', async () => {
    who.canManage = true
    const user = setup()
    await screen.findByText('Customers mostly raised Slow export.')
    http.POST.mockResolvedValue({ data: { ...REPORT, summary: 'A fresh summary of Slow export.' } })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('A fresh summary of Slow export.')).toBeInTheDocument()
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/executive-report/refresh', { params: { path: { campaign_id: 'c1' } } })
    expect(toast.success).toHaveBeenCalledWith('The report is up to date.')
  })

  it('says so when the refresh fails, and keeps the report on screen', async () => {
    who.canManage = true
    const user = setup()
    await screen.findByText('Customers mostly raised Slow export.')
    http.POST.mockResolvedValue({ error: { detail: 'Only an owner or PM can refresh the report' } })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Only an owner or PM can refresh the report'))
    expect(screen.getByText('Customers mostly raised Slow export.')).toBeInTheDocument()
  })

  it('shows the health score with its working, the numbers and the summary', async () => {
    setup()
    expect(await screen.findByRole('heading', { name: 'Q3 Launch' })).toBeInTheDocument()
    const health = screen.getByLabelText('Product health score')
    expect(within(health).getByText('55')).toBeInTheDocument()
    expect(within(health).getByText('Needs attention')).toBeInTheDocument()
    expect(screen.getByText(/The formula text\./)).toBeInTheDocument()
    expect(screen.getByText(/2 of 4 pain points and requests are negative, which weigh 1\.8/)).toBeInTheDocument()
    expect(screen.getByText('Approved sources').previousElementSibling).toHaveTextContent('2')
    expect(screen.getByText('Customers mostly raised Slow export.')).toBeInTheDocument()
  })

  it('lists each top theme with its recommendation and evidence', async () => {
    setup()
    const first = (await screen.findByRole('heading', { name: 'Slow export' })).closest('li')!
    expect(within(first).getByText(/Fix export\. Make export fast/)).toBeInTheDocument()
    expect(within(first).getByText(/3 quotes from 2 sources, confidence 5 of 10/)).toBeInTheDocument()
    const second = screen.getByRole('heading', { name: 'Onboarding gaps' }).closest('li')!
    expect(within(second).queryByText(/Recommendation/)).not.toBeInTheDocument() // no card yet: nothing is invented
    expect(within(second).getByText(/1 quote from 1 source$/)).toBeInTheDocument()
  })

  it('places cards in their quadrant and plans in their column', async () => {
    setup()
    const big = await screen.findByLabelText('Big bets')
    expect(within(big).getByText('Fix export')).toBeInTheDocument()
    expect(within(big).getByText('I 10 · E 4')).toBeInTheDocument()
    expect(within(screen.getByLabelText('Fill-ins')).getByText('Metric glossary')).toBeInTheDocument()
    expect(within(screen.getByLabelText('Quick wins')).getByText('Nothing here.')).toBeInTheDocument()
    expect(within(screen.getByLabelText('Now')).getByText(/Addresses 3 pain points from 2 sources, 75%/)).toBeInTheDocument()
    expect(within(screen.getByLabelText('Next')).getByText('Nothing planned.')).toBeInTheDocument()
  })

  it('has no Who is affected section when there are no personas, and shows one per persona when there are', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Q3 Launch' })
    expect(screen.queryByText('Who is affected')).not.toBeInTheDocument()
  })

  it('names the customer groups written up as personas, with their share and frustrations', async () => {
    setup({ ...REPORT, personas: [
      { name: 'The Finance Admin', segment: 'Enterprise', weight: 3, pain_points: 2, share: 50, frustrations: ['Exports time out', 'Manual CSV merging'] },
      { name: 'The Hobbyist', segment: 'Free', weight: 1, pain_points: 1, share: 25, frustrations: [] },
    ] })
    expect(await screen.findByText('Who is affected')).toBeInTheDocument()
    const admin = screen.getByLabelText('The Finance Admin')
    expect(within(admin).getByText('50%')).toBeInTheDocument()
    expect(within(admin).getByText('Enterprise · 2 pain points')).toBeInTheDocument()
    expect(within(admin).getByText('Exports time out')).toBeInTheDocument()
    expect(within(screen.getByLabelText('The Hobbyist')).getByText('Free · 1 pain point')).toBeInTheDocument()
  })

  it('opens a report frozen before personas existed', async () => {
    const { personas: _gone, ...old } = REPORT
    setup(old as ExecutiveReport)
    await screen.findByRole('heading', { name: 'Q3 Launch' })
    expect(screen.queryByText('Who is affected')).not.toBeInTheDocument()
  })

  it('says so when there is no written summary', async () => {
    setup({ ...REPORT, summary: null })
    expect(await screen.findByText(/A written summary is not available right now/)).toBeInTheDocument()
  })

  it('has no score and skips the matrix and plan for an empty campaign', async () => {
    setup({ ...REPORT, summary: null, health: { ...REPORT.health, score: null, label: null, insights: 0, negative: 0, weighted_negative: 0 }, numbers: { ...REPORT.numbers, insights: 0, roadmap_items: 0 }, top_themes: [], matrix: [], plan: { now: [], next: [], later: [] } })
    expect(await screen.findByLabelText('Product health score')).toHaveTextContent('–')
    expect(screen.queryByText('Priority matrix')).not.toBeInTheDocument()
    expect(screen.queryByText('Now, next, later')).not.toBeInTheDocument()
  })

  it('saves a PDF named after the campaign, and says so when it fails', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Download PDF/ }))
    await waitFor(() => expect(pdf.savePdf).toHaveBeenCalledTimes(1))
    expect(pdf.savePdf.mock.calls[0][1]).toBe('q3-launch-executive-report.pdf')
    pdf.savePdf.mockRejectedValueOnce(new Error('canvas'))
    await user.click(screen.getByRole('button', { name: /Download PDF/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Save as PDF')))
  })

  it('shows the error and a retry', async () => {
    http.GET.mockResolvedValue({ error: { detail: 'Server down' } })
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExecutiveReportTab campaignId="c1" /></QueryClientProvider>)
    expect(await screen.findByRole('alert')).toHaveTextContent('Server down')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
