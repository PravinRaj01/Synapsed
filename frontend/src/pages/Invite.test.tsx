import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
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
const auth = vi.hoisted(() => ({ getSession: vi.fn(), signOut: vi.fn() }))
vi.mock('@/lib/auth', () => ({ authClient: auth, getAccessToken: vi.fn(), clearAccessToken: vi.fn() }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import Invite from './Invite'

const preview = (over: Record<string, unknown> = {}) => ({ workspace_name: 'Jiivi and co', role: 'researcher', invited_by_name: 'Olivia', expires_at: '2026-11-10T00:00:00Z', state: 'open', ...over })

function show({ signedIn = false, invite = preview() as unknown, missing = false } = {}) {
  http.GET.mockImplementation(async (path: string) => (path === '/api/v1/invites/preview' ? (missing ? { error: { detail: 'This invite link is not valid' } } : { data: invite }) : { data: [] }))
  auth.getSession.mockResolvedValue({ data: signedIn ? { user: { id: 'u9', name: 'Gabi', email: 'gabi@example.com' } } : null })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/invite/tok-123']}>
        <Routes>
          <Route path="/invite/:token" element={<Invite />} />
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
          <Route path="/login" element={<p>Login page</p>} />
          <Route path="/signup" element={<p>Signup page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(auth).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
  auth.signOut.mockResolvedValue({})
  sessionStorage.clear()
})
afterEach(() => sessionStorage.clear())

describe('opening an invite link', () => {
  it('says who invited you, to what, and what the role can do, before you sign in', async () => {
    show()
    expect(await screen.findByRole('heading', { name: 'Olivia invited you to join Jiivi and co' })).toBeInTheDocument()
    expect(screen.getByText(/You would join as/)).toHaveTextContent('Researcher')
    expect(screen.getByText(/Add sources, run the analysis/)).toBeInTheDocument()
    expect(http.GET).toHaveBeenCalledWith('/api/v1/invites/preview', { params: { query: { token: 'tok-123' } } })
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create an account' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Join/ })).not.toBeInTheDocument()
  })

  it('remembers the link while you sign in or create an account, then the dashboard brings you back', async () => {
    const user = show()
    await screen.findByRole('button', { name: 'Sign in' })
    await waitFor(() => expect(sessionStorage.getItem('synapsed-pending-invite')).toBe('tok-123'))
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(await screen.findByText('Signup page')).toBeInTheDocument()
  })

  it('offers to join once you are signed in, and joins', async () => {
    http.POST.mockResolvedValue({ data: { workspace_id: 'w9', role: 'researcher' } })
    const user = show({ signedIn: true })
    expect(await screen.findByText('gabi@example.com')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument()
    sessionStorage.setItem('synapsed-pending-invite', 'tok-123')
    await user.click(screen.getByRole('button', { name: 'Join Jiivi and co' }))
    await waitFor(() => expect(http.POST).toHaveBeenCalledWith('/api/v1/invites/accept', { body: { token: 'tok-123' } }))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('You joined Jiivi and co.')
    expect(sessionStorage.getItem('synapsed-pending-invite')).toBeNull() // used up
  })

  it('says it plainly when you are signed in with the wrong address, and offers another account', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'This invite was sent to a different email address. Sign in with the address it was sent to' } })
    const user = show({ signedIn: true })
    await user.click(await screen.findByRole('button', { name: 'Join Jiivi and co' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('sent to a different email address')
    await user.click(screen.getByRole('button', { name: 'Use a different account' }))
    await waitFor(() => expect(auth.signOut).toHaveBeenCalled())
  })

  it.each([
    ['expired', /has expired/],
    ['used', /already been used/],
    ['revoked', /was withdrawn/],
  ])('says what happened to an invite that is %s, and offers no way to join', async (state, text) => {
    show({ signedIn: true, invite: preview({ state }) })
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Join/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the dashboard' })).toBeInTheDocument()
  })

  it('says a link that was never ours is not valid', async () => {
    show({ missing: true })
    expect(await screen.findByRole('heading', { name: 'This invite link is not valid' })).toBeInTheDocument()
    expect(sessionStorage.getItem('synapsed-pending-invite')).toBeNull()
  })

  it('asks search engines to stay away', async () => {
    show()
    await screen.findByRole('heading')
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow')
  })
})
