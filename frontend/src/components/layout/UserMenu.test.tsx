import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ signOut: vi.fn() }))
vi.mock('@/lib/session', () => ({
  useSession: () => ({ data: { id: 'u1', name: 'Priya Nair', email: 'priya@example.com' } }),
  useSignOut: () => ({ mutate: session.signOut, isPending: false }),
  initials: () => 'PN',
}))

import { UserMenu } from './UserMenu'

function open() {
  render(<MemoryRouter><UserMenu /></MemoryRouter>)
  return userEvent.setup()
}

beforeEach(() => session.signOut.mockReset())

describe('the account menu', () => {
  it('opens the docs', async () => {
    render(<MemoryRouter initialEntries={['/dashboard']}><Routes><Route path="/dashboard" element={<UserMenu />} /><Route path="/docs" element={<p>Docs page</p>} /></Routes></MemoryRouter>)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Docs and help' }))
    expect(await screen.findByText('Docs page')).toBeInTheDocument()
  })
})

describe('signing out from the account menu', () => {
  it('asks first, and does not sign out on choosing the menu item', async () => {
    const user = open()
    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByRole('menuitem', { name: /Sign out/ }))
    expect(await screen.findByRole('dialog', { name: 'Sign out of Synapsed?' })).toBeInTheDocument()
    expect(session.signOut).not.toHaveBeenCalled()
  })

  it('stays signed in on Cancel', async () => {
    const user = open()
    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByRole('menuitem', { name: /Sign out/ }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(session.signOut).not.toHaveBeenCalled()
  })

  it('stays signed in on Escape', async () => {
    const user = open()
    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByRole('menuitem', { name: /Sign out/ }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(session.signOut).not.toHaveBeenCalled()
  })

  it('signs out once confirmed', async () => {
    const user = open()
    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByRole('menuitem', { name: /Sign out/ }))
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(session.signOut).toHaveBeenCalledTimes(1)
  })
})
