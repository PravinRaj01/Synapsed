import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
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

import { badgeText, bellLabel, CHECK_ON_RETURN_AFTER_MS } from '@/lib/notifications'
import { useCampaign } from '@/stores/campaign'
import { NotificationBell } from './NotificationBell'

const notice = (id: string, over = {}) => ({ id, kind: 'anomaly', title: `Title ${id}`, body: null, link: '/roadmap/problem-space', created_at: new Date().toISOString(), unread: true, ...over })
let payload: { unread: number; items: ReturnType<typeof notice>[] }

function setup() {
  http.GET.mockImplementation(async () => ({ data: payload }))
  http.POST.mockResolvedValue({ data: undefined })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/dashboard" element={<NotificationBell />} />
          <Route path="/roadmap/problem-space" element={<p>Problem space page</p>} />
          <Route path="/vault" element={<p>Vault page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
  useCampaign.setState({ campaignId: 'c1' })
})

describe('the notification bell', () => {
  it('counts what is unread and lists it', async () => {
    payload = { unread: 2, items: [notice('a', { title: 'Slow export is up' }), notice('b', { kind: 'review', title: '2 sources are waiting for your review', body: 'Nothing is analysed until you approve it.', link: '/vault' })] }
    const user = setup()
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' })
    expect(within(bell).getByText('2')).toBeInTheDocument()
    await user.click(bell)
    expect(await screen.findByText('Slow export is up')).toBeInTheDocument()
    expect(screen.getByText('Nothing is analysed until you approve it.')).toBeInTheDocument()
  })

  it('opens the page a notification points at', async () => {
    payload = { unread: 1, items: [notice('b', { kind: 'review', title: '1 source is waiting for your review', link: '/vault' })] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Notifications/ }))
    await user.click(await screen.findByText('1 source is waiting for your review'))
    expect(await screen.findByText('Vault page')).toBeInTheDocument()
  })

  it('marks everything read without closing the list', async () => {
    payload = { unread: 1, items: [notice('a')] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Notifications/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Mark all read/ }))
    await waitFor(() => expect(http.POST).toHaveBeenCalledWith('/api/v1/notifications/read'))
    expect(screen.getByText('Title a')).toBeInTheDocument()
  })

  it('says so when there is nothing, and shows no count', async () => {
    payload = { unread: 0, items: [] }
    const user = setup()
    const bell = await screen.findByRole('button', { name: 'Notifications' })
    await user.click(bell)
    expect(await screen.findByText(/all caught up/)).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Mark all read/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Clear all/ })).not.toBeInTheDocument() // nothing to clear
    expect(screen.getByRole('menuitem', { name: 'Close notifications' })).toBeInTheDocument() // but it can always be closed
  })

  it('closes with its own button', async () => {
    payload = { unread: 1, items: [notice('a')] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Notifications/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Close notifications' }))
    await waitFor(() => expect(screen.queryByText('Title a')).not.toBeInTheDocument())
  })

  it('closes with Escape', async () => {
    payload = { unread: 1, items: [notice('a')] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Notifications/ }))
    expect(await screen.findByText('Title a')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Title a')).not.toBeInTheDocument())
  })

  it('clears the list for this person, and says it did', async () => {
    payload = { unread: 1, items: [notice('a'), notice('b', { unread: false })] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Notifications/ }))
    http.GET.mockImplementation(async () => ({ data: { unread: 0, items: [] } })) // what the server answers after clearing
    await user.click(await screen.findByRole('menuitem', { name: /Clear all/ }))
    await waitFor(() => expect(http.POST).toHaveBeenCalledWith('/api/v1/notifications/clear'))
    expect(await screen.findByText(/all caught up/)).toBeInTheDocument()
    expect(screen.queryByText('Title a')).not.toBeInTheDocument()
  })

  it('empties the list and the count at once, before the server answers', async () => {
    payload = { unread: 2, items: [notice('a'), notice('b')] }
    const user = setup()
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' })
    http.POST.mockImplementation(() => new Promise(() => {})) // the server never answers
    await user.click(bell)
    await user.click(await screen.findByRole('menuitem', { name: /Clear all/ }))
    expect(await screen.findByText(/all caught up/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Notifications', hidden: true })).toBeInTheDocument() // the open menu hides the rest of the page
  })

  it('drops the count and the new marks at once when marking read, before the server answers', async () => {
    payload = { unread: 1, items: [notice('a')] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }))
    expect(await screen.findByText(/· new/)).toBeInTheDocument()
    http.POST.mockImplementation(() => new Promise(() => {}))
    await user.click(screen.getByRole('menuitem', { name: /Mark all read/ }))
    await waitFor(() => expect(screen.queryByText(/· new/)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Notifications', hidden: true })).toBeInTheDocument() // the open menu hides the rest of the page
    expect(screen.getByText('Title a')).toBeInTheDocument()
  })

  it('puts the list back when the server refuses to clear', async () => {
    payload = { unread: 1, items: [notice('a')] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Notifications/ }))
    http.POST.mockResolvedValue({ error: { detail: 'Could not clear' } })
    await user.click(await screen.findByRole('menuitem', { name: /Clear all/ }))
    expect(await screen.findByText('Title a')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Notifications, 1 unread', hidden: true })).toBeInTheDocument()
  })

  it('offers Clear all even when everything has been read', async () => {
    payload = { unread: 0, items: [notice('a', { unread: false })] }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Notifications' }))
    expect(await screen.findByRole('menuitem', { name: /Clear all/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Mark all read/ })).not.toBeInTheDocument()
  })

  it('looks again when you come back to the window, but not more than every 30 seconds', async () => {
    payload = { unread: 1, items: [notice('a')] }
    setup()
    await screen.findByRole('button', { name: 'Notifications, 1 unread' }) // the first list has arrived
    payload = { unread: 2, items: [notice('s', { kind: 'info', title: 'Your shared report was opened' }), notice('a')] } // written while you were away
    const calls = http.GET.mock.calls.length
    fireEvent.focus(window) // straight back: too soon to ask again
    expect(http.GET.mock.calls.length).toBe(calls)
    const later = Date.now() + CHECK_ON_RETURN_AFTER_MS
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    try {
      fireEvent.focus(window)
      expect(await screen.findByRole('button', { name: 'Notifications, 2 unread' })).toBeInTheDocument()
    } finally {
      clock.mockRestore()
    }
  })

  it('looks again when the bell is opened', async () => {
    payload = { unread: 0, items: [] }
    const user = setup()
    const bell = await screen.findByRole('button', { name: 'Notifications' })
    payload = { unread: 1, items: [notice('s', { kind: 'info', title: 'Your shared report was opened' })] }
    await user.click(bell)
    expect(await screen.findByText('Your shared report was opened')).toBeInTheDocument()
  })

  it('has no bell before a campaign is chosen', () => {
    useCampaign.setState({ campaignId: null })
    payload = { unread: 0, items: [] }
    setup()
    expect(screen.queryByRole('button', { name: /Notifications/ })).not.toBeInTheDocument()
  })
})

describe('bell text', () => {
  it('shows nothing for zero and caps the count', () => {
    expect([0, 3, 9, 10, 40].map(badgeText)).toEqual([null, '3', '9', '9+', '9+'])
    expect([0, 1].map(bellLabel)).toEqual(['Notifications', 'Notifications, 1 unread'])
  })
})
