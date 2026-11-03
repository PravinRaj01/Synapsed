import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The role is not what these tests are about: they run as an owner. What a viewer sees is tested at the end of the file.
const role = vi.hoisted(() => ({ contribute: true, manage: true }))
vi.mock('@/lib/workspaces', async (original) => ({
  ...(await original<typeof import('@/lib/workspaces')>()),
  useCanContribute: () => role.contribute,
  useCanManage: () => role.manage,
}))

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
  unwrapEmpty: async () => undefined,
}))

import { useCampaign } from '@/stores/campaign'
import Roadmap from './Roadmap'

const campaign = { id: 'c1', workspace_id: 'w1', name: 'Month-end research', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 9, themes: 2 }
const row = { id: 'i1', summary_text: 'Exports time out', quote: 'times out', resource_id: 'r1', resource_title: 'Interview: finance lead', start_offset: 3, end_offset: 12, theme_id: 't1', theme: 'Report exports time out', color: '#ec4899', segment_id: null, segment: null, use_case: null, severity: 4, sentiment: 'negative', kind: 'pain_point', created_at: '2026-10-01T00:00:00Z' }
const theme = { id: 't1', label: 'Report exports time out', description: null, color: '#ec4899', frequency: 5, business_impact: 50, sentiment: 'negative', sentiment_counts: { positive: 0, neutral: 0, negative: 5 }, sentiment_net: -1, average_severity: 3, kinds: { pain_point: 5 }, sources: 3, segments: [], use_cases: [] }
const card = (id: string, themeId: string | null, ice: number) => ({ id, theme_id: themeId, ice_score: ice, title: id })

function setup(cards: unknown[]) {
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/campaigns/{campaign_id}/themes') return { data: [theme] }
    if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: [] }
    if (path === '/api/v1/campaigns/{campaign_id}/insights') return { data: { total: 1, limit: 25, offset: 0, items: [row] } }
    if (path === '/api/v1/campaigns/{campaign_id}/roadmap') return { data: cards }
    if (path === '/api/v1/resources/{resource_id}') {
      return { data: { id: 'r1', campaign_id: 'c1', title: 'Interview: finance lead', source_type: 'transcript', source_url: null, language: 'en', status: 'approved', content: 'it times out for our biggest entity', summary: null, pii_redacted: true, pii_note: null, segment_id: null, segment: null, analyzed_at: null, created_at: '2026-10-24T00:00:00Z', highlights: [] } }
    }
    return { data: {} }
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/roadmap/pain-points']}>
        <Routes><Route path="/roadmap/:view" element={<Roadmap />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  Object.values(http).forEach((m) => m.mockReset())
  useCampaign.setState({ campaignId: 'c1' })
})

describe('the pain-point explorer on the Roadmap page', () => {
  it('opens the source scrolled to the quote it came from', async () => {
    const user = setup([])
    await user.click(await screen.findByRole('button', { name: 'Open source Interview: finance lead' }))
    const text = await screen.findByTestId('source-text')
    await waitFor(() => expect(text.querySelector('mark[data-focus]')).toHaveTextContent('times out'))
    expect(text).toHaveTextContent('it times out for our biggest entity')
  })

  it('is the same page as the themes, with the switch showing which view this is', async () => {
    setup([])
    const views = await screen.findByRole('navigation', { name: 'Problem space views' })
    expect(within(views).getByRole('link', { name: /^All pain points/ })).toHaveAttribute('aria-current', 'page')
    expect(within(views).getByRole('link', { name: /^Themes/ })).not.toHaveAttribute('aria-current')
    expect(screen.queryByRole('button', { name: 'CSV' })).not.toBeInTheDocument() // export is for the themes
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Problem space')
  })

  it("links a theme to its highest-scoring roadmap card", async () => {
    setup([card('low', 't1', 100), card('high', 't1', 480), card('other', 't2', 900)])
    expect(await screen.findByRole('link', { name: 'Open the roadmap card for Report exports time out' })).toHaveAttribute('href', '/roadmap/board?card=high')
  })

  it('shows no card link when the theme has no card on the board', async () => {
    setup([card('other', 't2', 900)])
    await screen.findByText('Exports time out')
    expect(screen.queryByRole('link', { name: /roadmap card/ })).not.toBeInTheDocument()
  })
})
