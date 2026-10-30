import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecutiveReport } from '@/lib/executive'

const pdf = vi.hoisted(() => ({ saveDashboardPdf: vi.fn() }))
vi.mock('@/lib/studioPdf', () => pdf)
const toast = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/api', () => ({ api: {}, API_URL: 'https://api.test', unwrap: vi.fn() }))

import Shared from './Shared'

const REPORT = {
  campaign: 'Q3 Launch',
  generated_at: '2026-10-29T10:00:00Z',
  numbers: { sources: 2, insights: 4, themes: 1, critical: 2, feature_requests: 1, segments: 2, roadmap_items: 0 },
  health: { score: 55, label: 'Needs attention', insights: 4, negative: 2, weighted_negative: 1.8, formula: 'The formula text.' },
  summary: 'Customers mostly raised Slow export.',
  top_themes: [],
  matrix: [],
  quadrants: [],
  plan: { now: [], next: [], later: [] },
} as unknown as ExecutiveReport

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

function show(token = 'tok') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/shared/${encodeURIComponent(token)}`]}>
        <Routes><Route path="/shared/:token" element={<Shared />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  pdf.saveDashboardPdf.mockReset()
  toast.error.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('a shared report', () => {
  it('reads the report without signing in and says who shared it and until when', async () => {
    vi.mocked(fetch).mockReturnValue(reply(200, { report: REPORT, shared_by: 'Maya Lee', shared_at: '2026-10-29T10:00:00Z', expires_at: '2026-11-28T10:00:00Z' }))
    show('a b/c')
    expect(await screen.findByRole('heading', { name: 'Q3 Launch' })).toBeInTheDocument()
    expect(screen.getByText(/shared by Maya Lee/)).toBeInTheDocument()
    expect(screen.getByText('Customers mostly raised Slow export.')).toBeInTheDocument()
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://api.test/api/v1/shared/a%20b%2Fc') // the token is escaped; a plain request carries no sign-in header
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow')
  })

  it('explains an expired or revoked link without offering a retry', async () => {
    vi.mocked(fetch).mockReturnValue(reply(404, { detail: 'This link is not valid any more' }))
    show()
    expect(await screen.findByRole('heading', { name: 'This link is not valid any more' })).toBeInTheDocument()
    expect(screen.getByText(/Ask the person who sent it for a new link/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('offers a retry when the server fails', async () => {
    vi.mocked(fetch).mockReturnValue(reply(500, { detail: 'Server trouble' }))
    show()
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Server trouble')
  })

  describe('a shared dashboard', () => {
    const DASHBOARD = {
      campaign: 'Q3 Launch',
      generated_at: '2026-10-29T10:00:00Z',
      page: { filters: [], since: null, until: null },
      left_out: 0,
      tiles: [{ id: 'c', kind: 'chart', title: 'Themes', prompt: null, layout: { x: 0, y: 0, w: 6, h: 6 }, spec: null, result: null }],
    }
    const shared = { kind: 'dashboard', dashboard: DASHBOARD, report: null, shared_by: 'Maya Lee', shared_at: '2026-10-29T10:00:00Z', expires_at: '2026-11-28T10:00:00Z' }

    it('shows the frozen charts, not the report', async () => {
      vi.mocked(fetch).mockReturnValue(reply(200, shared))
      show()
      expect(await screen.findByRole('region', { name: 'Themes' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Q3 Launch' })).toBeInTheDocument()
      expect(screen.getByText(/shared by Maya Lee/)).toBeInTheDocument()
      expect(screen.queryByText('Product health')).not.toBeInTheDocument()
    })

    it('saves it as a PDF named after the campaign', async () => {
      vi.mocked(fetch).mockReturnValue(reply(200, shared))
      pdf.saveDashboardPdf.mockResolvedValue(undefined)
      show()
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Download PDF' }))
      await waitFor(() => expect(pdf.saveDashboardPdf).toHaveBeenCalledWith(DASHBOARD, 'q3-launch-dashboard.pdf'))
    })

    it('suggests Print when the PDF could not be made', async () => {
      vi.mocked(fetch).mockReturnValue(reply(200, shared))
      pdf.saveDashboardPdf.mockRejectedValue(new Error('no'))
      show()
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Download PDF' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Print')))
    })
  })
})
