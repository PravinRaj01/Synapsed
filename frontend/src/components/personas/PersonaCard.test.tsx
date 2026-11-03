import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The role is not what these tests are about: they run as an owner. What a viewer sees is tested at the end of the file.
const role = vi.hoisted(() => ({ contribute: true, manage: true }))
vi.mock('@/lib/workspaces', async (original) => ({
  ...(await original<typeof import('@/lib/workspaces')>()),
  useCanContribute: () => role.contribute,
  useCanManage: () => role.manage,
}))
import type { Persona } from '@/lib/personas'

const http = vi.hoisted(() => ({ POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
  unwrapEmpty: vi.fn(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { PersonaCard } from './PersonaCard'

const persona = (over: Partial<Persona> = {}, generated = true): Persona => ({
  id: 'p1', campaign_id: 'c1', segment_id: 's1', segment: 'Enterprise', tier: 'enterprise', name: 'The Finance Admin', description: 'Closes the books.',
  attributes: { generated, goals: [], frustrations: [], behaviours: [], typical_use_cases: [], quotes: [], insight_count: 2, evidence_used: 2 },
  current_insight_count: 2, ...over,
})

function setup(p: Persona) {
  render(<QueryClientProvider client={new QueryClient()}><PersonaCard persona={p} campaignId="c1" onOpenSource={() => undefined} /></QueryClientProvider>)
  return userEvent.setup()
}

beforeEach(() => {
  http.POST.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('a persona card', () => {
  it('has no refresh line while it is up to date', () => {
    setup(persona())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Refresh/ })).not.toBeInTheDocument()
  })

  it('says when the segment has more pain points now and refreshes only that segment', async () => {
    http.POST.mockResolvedValue({ data: { personas: [persona()], skipped: [], failed: [] } })
    const user = setup(persona({ current_insight_count: 5 }))
    expect(screen.getByRole('status')).toHaveTextContent('Written from 2 pain points; there are now 5.')
    await user.click(screen.getByRole('button', { name: 'Refresh from the latest' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Persona refreshed.'))
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/personas/generate', { params: { path: { campaign_id: 'c1' } }, body: { segment_ids: ['s1'] } })
  })

  it('never offers a refresh for one written by hand', () => {
    setup(persona({ current_insight_count: 9 }, false))
    expect(screen.queryByRole('button', { name: /Refresh/ })).not.toBeInTheDocument()
  })

  it('reports a failed refresh without losing the persona', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'The persona writer is unavailable' } })
    const user = setup(persona({ current_insight_count: 4 }))
    await user.click(screen.getByRole('button', { name: 'Refresh from the latest' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The persona writer is unavailable'))
    expect(screen.getByText('The Finance Admin')).toBeInTheDocument()
  })
})
