import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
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

import { ShareDialog } from './ShareDialog'

const LINK = { id: 'l1', created_at: '2026-10-20T10:00:00Z', expires_at: '2099-01-01T00:00:00Z', revoked_at: null, last_opened_at: null, active: true }

async function setup(links: unknown[] = []) {
  http.GET.mockResolvedValue({ data: links })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ShareDialog campaignId="c1" kind="report" /></QueryClientProvider>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Share' }))
  return user
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('sharing the report', () => {
  it('opens a popup from the Share button and closes it again', async () => {
    const user = await setup()
    expect(screen.getByRole('dialog', { name: 'Share with someone outside Synapsed' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks for the links only once the popup is open', async () => {
    http.GET.mockResolvedValue({ data: [] })
    render(<QueryClientProvider client={new QueryClient()}><ShareDialog campaignId="c1" kind="report" /></QueryClientProvider>)
    expect(http.GET).not.toHaveBeenCalled()
  })

  it('creates a link for the chosen number of days and shows it once to copy', async () => {
    http.POST.mockResolvedValue({ data: { ...LINK, id: 'l2', url: 'https://app.test/shared/abc123' } })
    const user = await setup()
    await user.selectOptions(screen.getByLabelText('Works for'), '7')
    await user.click(screen.getByRole('button', { name: 'Create link' }))
    expect(await screen.findByLabelText('Share link')).toHaveValue('https://app.test/shared/abc123')
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: 'c1' } }, body: { days: 7, kind: 'report' } })
    expect(screen.getByText(/not shown again/)).toBeInTheDocument()
  })

  it('offers a one-day link, worded in the singular, with 30 days chosen first', async () => {
    http.POST.mockResolvedValue({ data: { ...LINK, id: 'l3', url: 'https://app.test/shared/one' } })
    const user = await setup()
    const lasts = screen.getByLabelText('Works for')
    expect(lasts).toHaveValue('30')
    expect(within(lasts).getAllByRole('option').map((o) => o.textContent)).toEqual(['1 day', '7 days', '30 days', '90 days'])
    await user.selectOptions(lasts, '1')
    await user.click(screen.getByRole('button', { name: 'Create link' }))
    await screen.findByLabelText('Share link')
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: 'c1' } }, body: { days: 1, kind: 'report' } })
  })

  it('says so when the link could not be made', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'This campaign already has 20 active links. Revoke one first.' } })
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Create link' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This campaign already has 20 active links. Revoke one first.'))
    expect(screen.queryByLabelText('Share link')).not.toBeInTheDocument()
  })

  it('lists links with their state, and only an active one can be revoked', async () => {
    await setup([LINK, { ...LINK, id: 'l3', active: false, revoked_at: '2026-10-21T00:00:00Z' }, { ...LINK, id: 'l4', active: false, expires_at: '2026-01-01T00:00:00Z' }])
    expect(await screen.findByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Revoked')).toBeInTheDocument()
    expect(screen.getByText('Expired')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Revoke the link/ })).toHaveLength(1)
  })

  it('revokes a link', async () => {
    http.DELETE.mockResolvedValue({ data: undefined })
    const user = await setup([LINK])
    await user.click(await screen.findByRole('button', { name: /^Revoke the link/ }))
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links/{link_id}', { params: { path: { campaign_id: 'c1', link_id: 'l1' } } })
  })
})

describe('sharing the dashboard', () => {
  it('sends what is on screen and asks for dashboard links only', async () => {
    http.GET.mockResolvedValue({ data: [] })
    http.POST.mockResolvedValue({ data: { ...LINK, id: 'l9', kind: 'dashboard', url: 'https://app.test/shared/dash1' } })
    const payload = { doc: { v: 1, page: {}, tiles: [] }, specs: { a: null } }
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ShareDialog campaignId="c1" kind="dashboard" getDashboard={() => payload} /></QueryClientProvider>)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect(screen.getByText(/with the filters you have set/)).toBeInTheDocument()
    expect(screen.getByText(/Forecast charts are not included/)).toBeInTheDocument()
    expect(http.GET).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: 'c1' }, query: { kind: 'dashboard' } } })
    await user.click(screen.getByRole('button', { name: 'Create link' }))
    expect(await screen.findByLabelText('Share link')).toHaveValue('https://app.test/shared/dash1')
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/share-links', { params: { path: { campaign_id: 'c1' } }, body: { days: 30, kind: 'dashboard', doc: payload.doc, specs: payload.specs } })
  })
})
