import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { BUSY_WAIT_MS } from '@/lib/aiModels'
import { ReembedNotice } from './ReembedProgress'

const BASE = {
  mode: 'own', base_url: 'https://llm.acme.example/v1', key_hint: '1234', chat_model: 'acme-chat', embed_model: 'acme-embed',
  vision: false, transcribe_model: null, tested_at: null, test_report: [], reembed_state: 'running', reembed_done: 10,
  reembed_total: 100, reembed_error: null, reembed_busy: false, can_manage: false,
}
const at = (extra: object) => ({ data: { ...BASE, ...extra } })

function show(settings: object) {
  http.GET.mockResolvedValue(at(settings))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter><ReembedNotice workspaceId="w1" /></MemoryRouter>
    </QueryClientProvider>,
  )
}
const bar = () => screen.getByRole('progressbar', { name: 'Re-reading progress' })

beforeEach(() => Object.values(http).forEach((f) => f.mockReset()))
afterEach(() => vi.useRealTimers())

describe('re-reading sources, seen from Chat or the Vault', () => {
  it('shows nothing when no re-embed is under way', async () => {
    show({ reembed_state: 'idle' })
    await waitFor(() => expect(http.GET).toHaveBeenCalled())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(http.POST).not.toHaveBeenCalled()
  })

  it('is moved along by any member who has the page open, until it is done (#341)', async () => {
    http.POST.mockResolvedValueOnce(at({ reembed_done: 60 })).mockResolvedValueOnce(at({ reembed_state: 'idle', reembed_done: 100 }))
    show({})
    expect(await screen.findByText('Re-reading your sources with the new AI models')).toBeInTheDocument()
    await waitFor(() => expect(http.POST).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(http.POST).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/models/reembed', expect.anything())
  })

  it('waits before asking again when another page is running the step', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    http.POST.mockResolvedValueOnce(at({ reembed_busy: true })).mockResolvedValue(at({ reembed_done: 60 }))
    show({})
    await waitFor(() => expect(http.POST).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(BUSY_WAIT_MS - 1_000)
    expect(http.POST).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_500)
    await waitFor(() => expect(http.POST.mock.calls.length).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(bar()).toHaveAttribute('aria-valuenow', '60'))
  })

  it('after a failure, tells a member that an owner continues it, and does not retry', async () => {
    show({ reembed_state: 'failed', reembed_error: 'The endpoint answered 503.' })
    expect(await screen.findByRole('alert')).toHaveTextContent('The endpoint answered 503.')
    expect(screen.getByText('An owner can continue it in Settings, AI models.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(http.POST).not.toHaveBeenCalled()
  })

  it('after a failure, sends an owner to Settings to continue it', async () => {
    show({ reembed_state: 'failed', can_manage: true })
    expect(await screen.findByRole('link', { name: 'Continue it in Settings, AI models' })).toHaveAttribute('href', '/settings/ai-models')
  })
})
