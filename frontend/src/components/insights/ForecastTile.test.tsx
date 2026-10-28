import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import type { Tile } from '@/lib/dashboard'
import { ForecastTile } from './ForecastTile'

const tile: Tile = {
  id: 'f1', kind: 'forecast', title: 'Weighted pain points per week about Exports, 8 weeks ahead', prompt: null,
  forecast: { metric: 'impact', theme_id: 't1', segment_id: null, horizon_weeks: 8, narrative: false },
  layout: { x: 0, y: 0, w: 6, h: 8 },
}
const forecast = {
  metric: 'impact', scope: {}, estimate: true, trend: 'rising', weekly_change: 1.5, method: 'Holt', weeks_used: 6, interval: '80%', narrative: null,
  series: [{ week: '2026-10-05', value: 4, partial: false }, { week: '2026-10-12', value: 6, partial: false }],
  forecast: [{ week: '2026-10-19', value: 7, lower: 5, upper: 9 }],
  note: 'An estimate from past weekly counts only.',
}

function show(over: Partial<Tile> = {}) {
  const handlers = { onRemove: vi.fn(), onNudge: vi.fn(), onMove: vi.fn() }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ForecastTile tile={{ ...tile, ...over }} campaignId="c1" wide {...handlers} />
    </QueryClientProvider>,
  )
  return { user: userEvent.setup(), ...handlers }
}

beforeEach(() => http.POST.mockReset())

describe('a forecast tile on the dashboard', () => {
  it('asks for the forecast its settings describe, without a written summary, and says what it shows', async () => {
    http.POST.mockResolvedValue({ data: forecast })
    show()
    const region = screen.getByRole('region', { name: tile.title! })
    expect(await within(region).findByText('Rising by about 1.5 impact points a week')).toBeInTheDocument()
    expect(within(region).getByText('Estimate')).toBeInTheDocument()
    expect(within(region).getByText(/An estimate from past weekly counts only. Covers the whole campaign./)).toBeInTheDocument()
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/forecast', {
      params: { path: { campaign_id: 'c1' } },
      body: { metric: 'impact', theme_id: 't1', segment_id: null, horizon_weeks: 8, narrative: false, resource_ids: [] }, // no model call just to open the dashboard
    })
  })

  it('follows the sources it was saved with, and says so', async () => {
    http.POST.mockResolvedValue({ data: forecast })
    show({ forecast: { ...tile.forecast!, resource_ids: ['r1', 'r2'] } })
    expect(await screen.findByText(/From 2 chosen sources\./)).toBeInTheDocument()
    expect(http.POST.mock.calls[0][1].body.resource_ids).toEqual(['r1', 'r2'])
  })

  it('says why there is nothing to draw, and offers another try when it fails', async () => {
    http.POST.mockResolvedValueOnce({ data: { ...forecast, series: [], forecast: null, trend: null } })
    const first = show()
    expect(await screen.findByText(/nothing to chart/)).toBeInTheDocument()
    first.onRemove.mockClear()

    http.POST.mockReset()
    http.POST.mockResolvedValue({ error: { detail: 'The forecast service is unavailable.' } })
    document.body.innerHTML = ''
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent('The forecast service is unavailable.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('offers the same arranging and removing menu as every other tile', async () => {
    http.POST.mockResolvedValue({ data: forecast })
    const { user, onRemove } = show()
    await user.click(await screen.findByRole('button', { name: `Options for ${tile.title}` }))
    await user.click(await screen.findByRole('menuitem', { name: 'Remove from dashboard' }))
    expect(onRemove).toHaveBeenCalled()
  })
})
