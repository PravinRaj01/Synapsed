import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
  unwrapEmpty: async (call: Promise<{ error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { MembersCard } from './MembersCard'

const person = (id: string, name: string, role: string, you = false) => ({ user_id: id, name, email: `${name.toLowerCase()}@example.com`, role, joined_at: '2026-10-20T00:00:00Z', is_you: you })
const TEAM = [person('u1', 'Olivia', 'owner'), person('u2', 'Paul', 'pm'), person('u3', 'Rita', 'researcher'), person('u4', 'Vera', 'viewer')]
const open = (id: string, email: string, role = 'viewer') => ({ id, email, role, created_at: '2026-11-01T00:00:00Z', expires_at: new Date(Date.now() + 5 * 86_400_000).toISOString() })

function show(myId: string, myRole: string, extras: { invites?: unknown[] } = {}) {
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/workspaces/{workspace_id}/members') return { data: TEAM.map((m) => ({ ...m, is_you: m.user_id === myId })) }
    if (path === '/api/v1/workspaces/{workspace_id}/invites') return { data: extras.invites ?? [] }
    return { data: [] }
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MembersCard workspaceId="w1" myRole={myRole} />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('the people in a workspace', () => {
  it('lists everyone with their role and marks you', async () => {
    show('u2', 'pm')
    const people = within(await screen.findByRole('region', { name: 'Members' }))
    expect(people.getAllByRole('listitem')).toHaveLength(4)
    expect(people.getByText('(you)')).toBeInTheDocument()
    expect(people.getByText('olivia@example.com')).toBeInTheDocument()
    expect(screen.getByText('4 people. Each can do what their role allows, everywhere in the workspace.')).toBeInTheDocument()
  })

  it('lets an owner give anyone any of the four roles, but not change their own', async () => {
    show('u1', 'owner')
    const select = await screen.findByRole('combobox', { name: 'Role for Vera' })
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Owner', 'PM', 'Researcher', 'Viewer'])
    expect(screen.getByRole('combobox', { name: 'Role for Paul' })).toBeInTheDocument() // an owner may change another PM
    expect(screen.queryByRole('combobox', { name: 'Role for Olivia' })).not.toBeInTheDocument() // their own role is a label: they could lock themselves out
    expect(screen.getByRole('button', { name: 'Leave this workspace' })).toBeInTheDocument()
  })

  it('lets a PM change the lower roles but never make or change an owner', async () => {
    show('u2', 'pm')
    const select = await screen.findByRole('combobox', { name: 'Role for Vera' })
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['PM', 'Researcher', 'Viewer'])
    expect(screen.queryByRole('combobox', { name: 'Role for Olivia' })).not.toBeInTheDocument() // the owner is only a label to a PM
    expect(screen.queryByRole('button', { name: 'Remove Olivia' })).not.toBeInTheDocument()
  })

  it('changes a role and says so', async () => {
    http.PATCH.mockResolvedValue({ data: { user_id: 'u4', role: 'researcher' } })
    const user = show('u1', 'owner')
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Role for Vera' }), 'researcher')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Vera is now Researcher.'))
    expect(http.PATCH).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/members/{member_id}', { params: { path: { workspace_id: 'w1', member_id: 'u4' } }, body: { role: 'researcher' } })
  })

  it('shows the reason when the server refuses (the last owner)', async () => {
    http.PATCH.mockResolvedValue({ error: { detail: 'A workspace needs at least one owner. Make someone else an owner first' } })
    const user = show('u1', 'owner')
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Role for Paul' }), 'viewer')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('at least one owner')))
  })

  it('asks before removing someone, and removes them when asked', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = show('u1', 'owner')
    await user.click(await screen.findByRole('button', { name: 'Remove Rita' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove Rita?' })
    expect(http.DELETE).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Remove them' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rita was removed.'))
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/members/{member_id}', { params: { path: { workspace_id: 'w1', member_id: 'u3' } } })
  })

  it('keeps everyone when the removal is cancelled', async () => {
    const user = show('u1', 'owner')
    await user.click(await screen.findByRole('button', { name: 'Remove Rita' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(http.DELETE).not.toHaveBeenCalled()
  })

  it('lets anyone leave, with a question first', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = show('u4', 'viewer')
    await user.click(await screen.findByRole('button', { name: 'Leave this workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Leave this workspace?' })
    await user.click(within(dialog).getByRole('button', { name: 'Leave the workspace' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('You left the workspace.'))
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/members/{member_id}', { params: { path: { workspace_id: 'w1', member_id: 'u4' } } })
  })
})

describe('what a researcher or viewer sees', () => {
  it.each([['u3', 'researcher'], ['u4', 'viewer']])('shows a %s the people and nothing to change', async (id, role) => {
    show(id, role)
    await screen.findByRole('region', { name: 'Members' })
    expect(screen.queryByRole('region', { name: 'Invite someone' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Open invites' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /^Role for/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()
    expect(http.GET.mock.calls.some(([p]) => p === '/api/v1/workspaces/{workspace_id}/invites')).toBe(false) // it is not even asked for
    expect(screen.getByRole('button', { name: 'Leave this workspace' })).toBeInTheDocument()
  })
})

describe('inviting', () => {
  const type = async (user: ReturnType<typeof userEvent.setup>, email: string, role?: string) => {
    await user.type(await screen.findByLabelText('Email address'), email)
    if (role) await user.selectOptions(screen.getByLabelText('Role'), role)
    await user.click(screen.getByRole('button', { name: 'Send invite' }))
  }

  it('sends an invite with the chosen role and shows the link once', async () => {
    http.POST.mockResolvedValue({ data: { invite: open('i1', 'new@example.com', 'viewer'), link: 'https://app.test/invite/abc', emailed: true } })
    const user = show('u1', 'owner')
    await type(user, ' new@example.com ', 'viewer')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invite sent to new@example.com.'))
    expect(http.POST).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/invites', { params: { path: { workspace_id: 'w1' } }, body: { email: 'new@example.com', role: 'viewer' } })
    const status = await screen.findByRole('status')
    expect(within(status).getByText('new@example.com')).toBeInTheDocument()
    expect(within(status).getByLabelText('Invite link')).toHaveValue('https://app.test/invite/abc')
    expect(within(status).getByText(/only time the link is shown/)).toBeInTheDocument()
    expect(screen.getByLabelText('Email address')).toHaveValue('') // ready for the next one
  })

  it('says so, and hands over the link, when the email could not be sent', async () => {
    http.POST.mockResolvedValue({ data: { invite: open('i1', 'new@example.com'), link: 'https://app.test/invite/abc', emailed: false } })
    const user = show('u2', 'pm')
    await type(user, 'new@example.com')
    expect(await screen.findByText(/The email could not be sent/)).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('share the link yourself'))
    expect(screen.getByLabelText('Invite link')).toHaveValue('https://app.test/invite/abc')
  })

  it('never offers Owner as an invite role, and says what the chosen role can do', async () => {
    show('u1', 'owner')
    const role = await screen.findByLabelText('Role')
    expect(within(role).getAllByRole('option').map((o) => o.textContent)).toEqual(['PM', 'Researcher', 'Viewer'])
    expect(screen.getByText(/Add sources, run the analysis, write personas and PRDs/)).toBeInTheDocument() // Researcher is the default
  })

  it('shows the server reason, such as someone already being a member', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'That person is already a member' } })
    const user = show('u1', 'owner')
    await type(user, 'paul@example.com')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That person is already a member'))
  })

  it('does nothing without an address', async () => {
    show('u1', 'owner')
    expect(await screen.findByRole('button', { name: 'Send invite' })).toBeDisabled()
  })
})

describe('invites that are waiting', () => {
  it('lists them with their role and time left, and says so when there are none', async () => {
    show('u1', 'owner', { invites: [open('i1', 'a@example.com', 'viewer'), open('i2', 'b@example.com', 'pm')] })
    const region = within(await screen.findByRole('region', { name: 'Open invites' }))
    expect(await region.findByText('a@example.com')).toBeInTheDocument()
    expect(region.getByText(/Viewer · expires in 5 days/)).toBeInTheDocument()
    expect(region.getByText(/PM · expires in 5 days/)).toBeInTheDocument()
  })

  it('has a quiet empty state', async () => {
    show('u1', 'owner')
    expect(await screen.findByText(/No open invites/)).toBeInTheDocument()
  })

  it('sends one again with the same role, and shows the new link', async () => {
    http.POST.mockResolvedValue({ data: { invite: open('i9', 'a@example.com', 'viewer'), link: 'https://app.test/invite/fresh', emailed: true } })
    const user = show('u1', 'owner', { invites: [open('i1', 'a@example.com', 'viewer')] })
    await user.click(await screen.findByRole('button', { name: 'Send again to a@example.com' }))
    await waitFor(() => expect(http.POST).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/invites', { params: { path: { workspace_id: 'w1' } }, body: { email: 'a@example.com', role: 'viewer' } }))
    expect(await screen.findByLabelText('Invite link')).toHaveValue('https://app.test/invite/fresh')
  })

  it('withdraws one', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = show('u1', 'owner', { invites: [open('i1', 'a@example.com')] })
    await user.click(await screen.findByRole('button', { name: 'Withdraw the invite to a@example.com' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invite to a@example.com withdrawn.'))
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/invites/{invite_id}', { params: { path: { invite_id: 'i1' } } })
  })
})
