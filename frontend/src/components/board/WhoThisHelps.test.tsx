import { breakdownFixture } from '@/test/fixtures'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Persona } from '@/lib/personas'

const http = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { WhoThisHelps } from './WhoThisHelps'

const persona = (over: Partial<Persona> = {}): Persona => ({
  id: 'p1', campaign_id: 'c1', segment_id: 'seg-e', segment: 'Enterprise', tier: 'enterprise', name: 'The Finance Admin', description: 'Closes the books.',
  attributes: { generated: true, goals: [], frustrations: [], behaviours: [], typical_use_cases: [], quotes: [], insight_count: 2, evidence_used: 2 },
  current_insight_count: 2, ...over,
})

function setup(personas: Persona[]) {
  http.GET.mockImplementation(async (path: string) =>
    path === '/api/v1/campaigns/{campaign_id}/personas' ? { data: personas } : { data: breakdownFixture() })
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WhoThisHelps themeId="t1" campaignId="c1" /></QueryClientProvider>)
}

beforeEach(() => http.GET.mockReset())

describe('who this helps', () => {
  it('shows the persona whose segment raised the theme, with its share', async () => {
    setup([persona()])
    const region = await screen.findByRole('region', { name: 'Who this helps' })
    expect(within(region).getByText('The Finance Admin')).toBeInTheDocument()
    expect(within(region).getByText('Enterprise')).toBeInTheDocument()
    expect(within(region).getByText(/2 pain points/)).toHaveTextContent('72%')
  })

  it('renders nothing at all when there are no personas', async () => {
    const { container } = setup([])
    await vi.waitFor(() => expect(http.GET).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when no persona belongs to a segment that raised the theme', async () => {
    const { container } = setup([persona({ segment_id: 'seg-other', segment: 'Free' })])
    await vi.waitFor(() => expect(http.GET).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
  })
})
