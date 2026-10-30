import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const phone = vi.hoisted(() => ({ wide: true }))
vi.mock('@/lib/useWide', () => ({ useWide: () => phone.wide }))
vi.mock('@/components/campaigns/NewCampaignDialog', () => ({ NewCampaignDialog: () => null }))
vi.mock('@/components/tour/Tour', () => ({ Tour: () => null }))
vi.mock('./Sidebar', () => ({ Sidebar: () => null }))
vi.mock('./MobileNav', () => ({ MobileNav: () => <button type="button">Open menu</button> }))
vi.mock('./NotificationBell', () => ({ NotificationBell: () => <button type="button">Notifications</button> }))
vi.mock('./UserMenu', () => ({ UserMenu: () => <button type="button">Account menu</button> }))
vi.mock('./CampaignScope', () => ({ CampaignScope: ({ block }: { block?: boolean }) => <button type="button" data-block={block ? 'yes' : 'no'}>Campaign scope</button> }))

import { AppShell } from './AppShell'

function show() {
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  return screen.getByRole('banner')
}

beforeEach(() => {
  phone.wide = true
})

describe('the top bar', () => {
  it('holds the menu, the campaign picker, the bell and the account on a wide screen', () => {
    const bar = show()
    for (const name of ['Open menu', 'Campaign scope', 'Notifications', 'Account menu']) expect(within(bar).getByRole('button', { name })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Campaign scope' })).toHaveAttribute('data-block', 'no')
    expect(screen.getAllByRole('button', { name: 'Campaign scope' })).toHaveLength(1)
  })

  it('keeps only the menu, the bell and the account on a phone, and gives the campaign picker a row of its own', () => {
    phone.wide = false
    const bar = show()
    for (const name of ['Open menu', 'Notifications', 'Account menu']) expect(within(bar).getByRole('button', { name })).toBeInTheDocument()
    expect(within(bar).queryByRole('button', { name: 'Campaign scope' })).not.toBeInTheDocument()
    const picker = screen.getByRole('button', { name: 'Campaign scope' })
    expect(picker).toHaveAttribute('data-block', 'yes') // the full-width version
    expect(bar.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy() // under the bar, above the page
    expect(picker.compareDocumentPosition(screen.getByText('Dashboard page')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Campaign scope' })).toHaveLength(1) // one picker, so the tour and the menu have one target
  })
})
