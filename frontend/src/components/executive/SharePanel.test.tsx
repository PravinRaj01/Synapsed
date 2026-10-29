import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  API_URL: '',
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { SharePanel } from './SharePanel'

const LINK = { id: 'l1', created_at: '2026-10-20T10:00:00Z', expires_at: '2099-01-01T00:00:00Z', revoked_at: null, last_opened_at: null, active: true }

function setup(links: unknown[] = []) {
  http.GET.mockResolvedValue({ data: links })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SharePanel campaignId="c1" /></QueryClientProvider>)
  return userEvent.setup()
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('sharing the report', () => {
  it('creates a link for the chosen number of days and shows it once to copy', async () => {
    http.POST.mockResolvedValue({ data: { ...LINK, id: 'l2', url: 'https://app.test/shared/abc123' } })
    const user = setup()
    await user.selectOptions(screen.getByLabelText('Works for'), '7')
    await user.click(screen.getByRole('button', { name: 'Create link' }))
    expect(await screen.findByLabelText('Share link')).toHaveValue('https://app.test/shared/abc123')
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: 'c1' } }, body: { days: 7 } })
    expect(screen.getByText(/not shown again/)).toBeInTheDocument()
  })

  it('says so when the link could not be made', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'This campaign already has 20 active links. Revoke one first.' } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Create link' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This campaign already has 20 active links. Revoke one first.'))
    expect(screen.queryByLabelText('Share link')).not.toBeInTheDocument()
  })

  it('lists links with their state, and only an active one can be revoked', async () => {
    setup([LINK, { ...LINK, id: 'l3', active: false, revoked_at: '2026-10-21T00:00:00Z' }, { ...LINK, id: 'l4', active: false, expires_at: '2026-01-01T00:00:00Z' }])
    expect(await screen.findByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Revoked')).toBeInTheDocument()
    expect(screen.getByText('Expired')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Revoke the link/ })).toHaveLength(1)
  })

  it('revokes a link', async () => {
    http.DELETE.mockResolvedValue({ data: undefined })
    const user = setup([LINK])
    await user.click(await screen.findByRole('button', { name: /^Revoke the link/ }))
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links/{link_id}', { params: { path: { campaign_id: 'c1', link_id: 'l1' } } })
  })
})
