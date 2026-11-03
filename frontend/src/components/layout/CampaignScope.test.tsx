import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The role is not what these tests are about: they run as an owner. What a viewer sees is tested at the end of the file.
const role = vi.hoisted(() => ({ contribute: true, manage: true }))
vi.mock('@/lib/workspaces', async (original) => ({
  ...(await original<typeof import('@/lib/workspaces')>()),
  useCanContribute: () => role.contribute,
  useCanManage: () => role.manage,
}))

const campaigns = vi.hoisted(() => ({ result: {} as Record<string, unknown> }))
vi.mock('@/lib/campaigns', () => ({ useCampaigns: () => campaigns.result }))

import { useCampaign } from '@/stores/campaign'
import { useNewCampaign } from '@/stores/newCampaign'
import { CampaignScope } from './CampaignScope'

const two = [
  { id: 'c1', name: 'Enterprise churn' },
  { id: 'c2', name: 'Onboarding' },
]

function show() {
  return render(
    <MemoryRouter>
      <CampaignScope />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  useCampaign.setState({ campaignId: null })
  useNewCampaign.setState({ open: false })
})

describe('campaign scope', () => {
  it('does not crash or forget the saved campaign when the list fails to load', () => {
    // Every render of the old code made a fresh empty list, so its effect ran, set state and rendered again, forever.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    useCampaign.setState({ campaignId: 'c2' })
    campaigns.result = { data: undefined, isLoading: false, isError: true }
    show()
    expect(screen.getByRole('button', { name: 'Campaign scope' })).toBeInTheDocument()
    expect(useCampaign.getState().campaignId).toBe('c2')
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('falls back to the first campaign when the saved one is gone', () => {
    useCampaign.setState({ campaignId: 'deleted' })
    campaigns.result = { data: two, isLoading: false, isError: false }
    show()
    expect(useCampaign.getState().campaignId).toBe('c1')
    expect(screen.getByText('Enterprise churn')).toBeInTheDocument()
  })

  it('opens the New campaign popup from the picker instead of leaving the page', async () => {
    campaigns.result = { data: two, isLoading: false, isError: false }
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Campaign scope' }))
    await user.click(await screen.findByRole('menuitem', { name: 'New campaign' }))
    expect(useNewCampaign.getState().open).toBe(true)
  })

  it('keeps the saved campaign while the list is still loading', () => {
    useCampaign.setState({ campaignId: 'c2' })
    campaigns.result = { data: undefined, isLoading: true, isError: false }
    show()
    expect(useCampaign.getState().campaignId).toBe('c2')
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })

  it('clears the choice when there are genuinely no campaigns', () => {
    useCampaign.setState({ campaignId: 'c2' })
    campaigns.result = { data: [], isLoading: false, isError: false }
    show()
    expect(useCampaign.getState().campaignId).toBeNull()
    expect(screen.getByText('No campaign')).toBeInTheDocument()
  })
})

describe('campaign store', () => {
  it('does not notify anyone when the campaign is set to what it already is', () => {
    useCampaign.setState({ campaignId: 'c1' })
    const listener = vi.fn()
    const stop = useCampaign.subscribe(listener)
    useCampaign.getState().setCampaign('c1')
    expect(listener).not.toHaveBeenCalled()
    useCampaign.getState().setCampaign('c2')
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
  })
})

describe('campaign scope on a phone', () => {
  it('is a full-width row that says Campaign beside the name, and stays compact in the top bar otherwise', () => {
    campaigns.result = { data: two, isLoading: false, isError: false }
    useCampaign.setState({ campaignId: 'c2' })
    const { unmount } = render(<MemoryRouter><CampaignScope block /></MemoryRouter>)
    const row = screen.getByRole('button', { name: 'Campaign scope' })
    expect(row).toHaveClass('w-full')
    expect(within(row).getByText('Campaign')).toBeInTheDocument()
    expect(within(row).getByText('Onboarding')).toBeInTheDocument()
    unmount()
    render(<MemoryRouter><CampaignScope /></MemoryRouter>)
    const compact = screen.getByRole('button', { name: 'Campaign scope' })
    expect(compact).not.toHaveClass('w-full')
    expect(within(compact).queryByText('Campaign')).not.toBeInTheDocument()
  })
})

describe('who can start a campaign', () => {
  afterEach(() => { role.manage = true })

  it('offers New campaign to an owner or PM only', async () => {
    campaigns.result = { data: two, isLoading: false, isError: false }
    useCampaign.setState({ campaignId: 'c1' })
    const user = userEvent.setup()
    role.manage = false
    const { unmount } = show()
    await user.click(screen.getByRole('button', { name: 'Campaign scope' }))
    expect(screen.queryByRole('menuitem', { name: 'New campaign' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Onboarding' })).toBeInTheDocument() // switching campaigns stays open to everyone
    unmount()
    role.manage = true
    show()
    await user.click(screen.getByRole('button', { name: 'Campaign scope' }))
    expect(await screen.findByRole('menuitem', { name: 'New campaign' })).toBeInTheDocument()
  })
})
