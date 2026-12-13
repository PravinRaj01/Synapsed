import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { VersionsDrawer } from './VersionsDrawer'

const version = (number: number, label: string, items = 3) => ({ number, label, created_by: null, created_at: '2026-11-01T09:30:00Z', items })
const restored = { id: 'a', campaign_id: 'c1', kind: 'dashboard', name: 'Main', version: 7, updated_by: null, updated_at: '', created_at: '', doc: { v: 1, page: {}, tiles: [] } }

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
  http.GET.mockResolvedValue({ data: [version(2, ''), version(1, 'Before the review', 1)] })
})

function show({ canManage = true, kind = 'dashboard' as 'dashboard' | 'workflow' } = {}) {
  const props = { onOpenChange: vi.fn(), flush: vi.fn().mockResolvedValue(undefined), onRestored: vi.fn() }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <VersionsDrawer open canvasId="a" campaignId="c1" kind={kind} name="Main" canManage={canManage} {...props} />
    </QueryClientProvider>,
  )
  return { ...props, user: userEvent.setup() }
}

describe('the versions drawer', () => {
  it('lists the versions with their label and how much is in each', async () => {
    show()
    const rows = within(await screen.findByRole('list')).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('v2')
    expect(rows[0]).toHaveTextContent('No label')
    expect(rows[0]).toHaveTextContent('3 tiles')
    expect(rows[1]).toHaveTextContent('Before the review')
    expect(rows[1]).toHaveTextContent('1 tile')
    expect(http.GET).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/versions', { params: { path: { canvas_id: 'a' } } })
  })

  it('counts nodes for a workflow', async () => {
    show({ kind: 'workflow' })
    expect(await screen.findByText(/3 nodes/)).toBeInTheDocument()
  })

  it('says so when there are none yet', async () => {
    http.GET.mockResolvedValue({ data: [] })
    show()
    expect(await screen.findByText(/No versions yet/)).toBeInTheDocument()
  })

  it('saves what is waiting first, then keeps a version with the label', async () => {
    http.POST.mockResolvedValue({ data: { version: version(3, 'Before the review'), created: true } })
    const { user, flush } = show()
    await user.type(await screen.findByLabelText('Label (optional)'), '  Before the review ')
    await user.click(screen.getByRole('button', { name: 'Save this version' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Version 3 saved.'))
    expect(flush).toHaveBeenCalledBefore(http.POST)
    expect(http.POST).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/versions', { params: { path: { canvas_id: 'a' } }, body: { label: 'Before the review', automatic: false } })
  })

  it('says nothing was added when the dashboard has not changed since the last version', async () => {
    http.POST.mockResolvedValue({ data: { version: version(2, ''), created: false } })
    const { user } = show()
    await user.click(await screen.findByRole('button', { name: 'Save this version' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Nothing has changed since version 2, so no new version was added.'))
  })

  it('asks before restoring, naming the version by its label, then shows the restored dashboard and says what was kept', async () => {
    http.POST.mockResolvedValue({ data: restored })
    const { user, onRestored } = show()
    await user.click(await screen.findByRole('button', { name: 'Restore version 1, “Before the review”' }))
    const dialog = await screen.findByRole('dialog', { name: 'Restore version 1, “Before the review”?' })
    expect(dialog).toHaveTextContent('Before restoring v1')
    expect(http.POST).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Restore version 1' }))
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(restored))
    expect(http.POST).toHaveBeenCalledWith('/api/v1/canvases/{canvas_id}/versions/{number}/restore', { params: { path: { canvas_id: 'a', number: 1 } } })
    expect(toast.success).toHaveBeenCalledWith('Back to version 1, “Before the review”. What was here is in Versions, so you can come back to it.')
  })

  it('changes nothing when the restore is cancelled', async () => {
    const { user, onRestored } = show()
    await user.click(await screen.findByRole('button', { name: 'Restore version 2' })) // no label, so the number alone
    expect(await screen.findByRole('dialog', { name: 'Restore version 2?' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(http.POST).not.toHaveBeenCalled()
    expect(onRestored).not.toHaveBeenCalled()
  })

  it('lets someone who cannot change the dashboard look, and nothing more', async () => {
    show({ canManage: false })
    await screen.findByRole('list')
    expect(screen.queryByRole('button', { name: 'Save this version' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Restore version/ })).not.toBeInTheDocument()
  })
})
