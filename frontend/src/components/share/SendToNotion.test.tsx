import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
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
vi.mock('@/lib/workspaces', () => ({ useActiveWorkspaceId: () => 'w1' }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { SendToNotion } from './SendToNotion'

function setup(status: string) {
  http.GET.mockResolvedValue({ data: { jira: {}, notion: { available: true, status, can_manage: true, workspace_name: null, page_title: null } } })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SendToNotion campaignId="c1" /></QueryClientProvider>)
  return userEvent.setup()
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('sending the report to Notion', () => {
  it('is not in the toolbar until Notion is connected with a page', async () => {
    setup('needs_page')
    await waitFor(() => expect(http.GET).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Send to Notion' })).not.toBeInTheDocument()
  })

  it('sends the report and offers to open the new page', async () => {
    http.POST.mockResolvedValue({ data: { url: 'https://www.notion.so/new-1' } })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const user = setup('connected')
    await user.click(await screen.findByRole('button', { name: 'Send to Notion' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Sent to Notion.', expect.objectContaining({ action: expect.objectContaining({ label: 'Open' }) })))
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/executive-report/notion', { params: { path: { campaign_id: 'c1' } } })
    toast.success.mock.calls[0][1].action.onClick()
    expect(open).toHaveBeenCalledWith('https://www.notion.so/new-1', '_blank', 'noopener')
    open.mockRestore()
  })

  it('says what went wrong when Notion refuses', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'Reconnect Notion in Settings' } })
    const user = setup('connected')
    await user.click(await screen.findByRole('button', { name: 'Send to Notion' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Reconnect Notion in Settings'))
  })
})
