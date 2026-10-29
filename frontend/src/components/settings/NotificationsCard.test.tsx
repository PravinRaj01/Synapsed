import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }))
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

import { NotificationsCard } from './NotificationsCard'

function setup(initial: boolean) {
  http.GET.mockResolvedValue({ data: { weekly_email: initial } })
  http.PUT.mockImplementation(async (_p: string, o: { body: { weekly_email: boolean } }) => ({ data: o.body }))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NotificationsCard /></QueryClientProvider>)
  return userEvent.setup()
}

beforeEach(() => {
  http.GET.mockReset()
  http.PUT.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('the weekly email setting', () => {
  it('starts off and turns on with one click', async () => {
    const user = setup(false)
    const toggle = await screen.findByRole('switch', { name: 'Email me every week' })
    expect(toggle).not.toBeChecked()
    await user.click(toggle)
    await waitFor(() => expect(http.PUT).toHaveBeenCalledWith('/api/v1/notification-prefs', { body: { weekly_email: true } }))
    await waitFor(() => expect(screen.getByRole('switch')).toBeChecked())
    expect(toast.success).toHaveBeenCalledWith('You will get the weekly email.')
  })

  it('turns off again', async () => {
    const user = setup(true)
    await user.click(await screen.findByRole('switch', { name: 'Email me every week' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalledWith('/api/v1/notification-prefs', { body: { weekly_email: false } }))
    expect(toast.success).toHaveBeenCalledWith('The weekly email is off.')
  })

  it('says so when the choice could not be saved', async () => {
    const user = setup(false)
    http.PUT.mockResolvedValue({ error: { detail: 'Server down' } })
    await user.click(await screen.findByRole('switch'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Server down'))
    expect(screen.getByRole('switch')).not.toBeChecked()
  })
})
