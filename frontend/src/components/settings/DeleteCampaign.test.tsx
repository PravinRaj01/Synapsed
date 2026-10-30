import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), DELETE: vi.fn() }))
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
const dl = vi.hoisted(() => ({ downloadText: vi.fn() }))
vi.mock('@/lib/download', () => dl)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import type { Campaign } from '@/lib/campaigns'
import { useCampaign } from '@/stores/campaign'
import { DeleteCampaign } from './DeleteCampaign'

const campaign = (patch: Partial<Campaign> = {}): Campaign => ({ id: 'c1', workspace_id: 'w1', name: 'Q3 Launch', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 1, themes: 2, ...patch })
const other = campaign({ id: 'c2', name: 'Churn research' })

let client: QueryClient
function setup(c: Campaign = campaign()) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['campaigns'], [c, other])
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/settings/campaign']}>
        <Routes>
          <Route path="/settings/campaign" element={<DeleteCampaign campaign={c} />} />
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

type User = ReturnType<typeof userEvent.setup>
const open = async (user: User) => {
  await user.click(screen.getByRole('button', { name: 'Delete campaign…' }))
  return screen.findByRole('dialog')
}
const progress = () => screen.getByRole('progressbar', { name: 'Deletion progress' })

beforeEach(() => {
  http.GET.mockReset()
  http.DELETE.mockReset()
  dl.downloadText.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  http.DELETE.mockResolvedValue({ response: { ok: true } })
  useCampaign.setState({ campaignId: 'c1' })
})

describe('deleting a campaign: the card', () => {
  it('says what it does, names the campaign, and deletes nothing until asked', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Delete this campaign' })).toBeInTheDocument()
    expect(screen.getByText(/It cannot be undone, so you are asked to keep a copy and to confirm first/)).toBeInTheDocument()
    expect(http.DELETE).not.toHaveBeenCalled()
  })
})

describe('step one: what will be deleted', () => {
  it('lists what goes with the campaign, with the counts, and warns that it cannot be undone', async () => {
    const user = setup()
    const dialog = await open(user)
    expect(within(dialog).getByRole('heading', { name: 'What will be deleted' })).toBeInTheDocument()
    const list = within(dialog).getByRole('region', { name: /Everything in/ })
    expect(within(list).getByText('3 sources and their stored files')).toBeInTheDocument()
    expect(within(list).getByText('1 pain point with their quotes')).toBeInTheDocument()
    expect(within(list).getByText(/2 themes, the roadmap and its PRDs/)).toBeInTheDocument()
    expect(within(list).getByText(/every share link, which stop working/)).toBeInTheDocument()
    expect(within(list).getByText('Everyone in this workspace loses it, and it cannot be brought back.')).toBeInTheDocument()
  })

  it('shows where you are and what happens next', async () => {
    const user = setup()
    const dialog = await open(user)
    expect(within(dialog).getByText('Step 1 of 3')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuenow', '0')
    expect(within(dialog).getByText(/Next you can download a copy of its results/)).toBeInTheDocument()
  })

  it('can be backed out of without deleting anything', async () => {
    const user = setup()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole('button', { name: 'Keep the campaign' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(http.DELETE).not.toHaveBeenCalled()
  })
})

describe('step two: keep a copy first', () => {
  async function toCopy(user: User) {
    const dialog = await open(user)
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }))
    await within(dialog).findByRole('heading', { name: 'Keep a copy first?' })
    return dialog
  }

  it('offers a copy of the results and will not go on until it is saved or waved away', async () => {
    const user = setup()
    const dialog = await toCopy(user)
    expect(within(dialog).getByText('Step 2 of 3')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuenow', '33')
    expect(within(dialog).getByText(/does not include the full text of your uploaded sources, so keep your own originals/)).toBeInTheDocument()
    const next = within(dialog).getByRole('button', { name: 'Continue to the last step' })
    expect(next).toBeDisabled()
    await user.click(within(dialog).getByRole('checkbox', { name: /I have saved what I need, or I do not need a copy/ }))
    expect(next).toBeEnabled()
  })

  it('downloads the results as a JSON file named after the campaign, and counts that as saved', async () => {
    http.GET.mockResolvedValue({ data: { campaign: { name: 'Q3 Launch' }, counts: { pain_points: 1 } } })
    const user = setup()
    const dialog = await toCopy(user)
    await user.click(within(dialog).getByRole('button', { name: 'Download a copy' }))
    expect(await within(dialog).findByText('Downloaded.')).toBeInTheDocument()
    expect(http.GET).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/export', { params: { path: { campaign_id: 'c1' } } })
    expect(dl.downloadText).toHaveBeenCalledTimes(1)
    const [filename, text, mime] = dl.downloadText.mock.calls[0]
    expect(filename).toBe('q3-launch-export.json')
    expect(mime).toBe('application/json')
    expect(JSON.parse(text)).toMatchObject({ campaign: { name: 'Q3 Launch' } })
    expect(within(dialog).getByRole('checkbox', { name: /I have saved what I need/ })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Download again' })).toBeInTheDocument()
  })

  it('says so when the copy could not be made, and still waits for a choice', async () => {
    http.GET.mockResolvedValue({ error: { detail: 'The server is waking up' } })
    const user = setup()
    const dialog = await toCopy(user)
    await user.click(within(dialog).getByRole('button', { name: 'Download a copy' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The server is waking up'))
    expect(dl.downloadText).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: 'Continue to the last step' })).toBeDisabled()
  })

  it('goes back to what will be deleted', async () => {
    const user = setup()
    const dialog = await toCopy(user)
    await user.click(within(dialog).getByRole('button', { name: 'Back' }))
    expect(await within(dialog).findByRole('heading', { name: 'What will be deleted' })).toBeInTheDocument()
  })
})

describe('step three: type the name', () => {
  async function toConfirm(user: User) {
    const dialog = await open(user)
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }))
    await user.click(await within(dialog).findByRole('checkbox'))
    await user.click(within(dialog).getByRole('button', { name: 'Continue to the last step' }))
    await within(dialog).findByRole('heading', { name: 'Type the name to delete it' })
    return dialog
  }

  it('keeps the delete button off until the name matches exactly', async () => {
    const user = setup()
    const dialog = await toConfirm(user)
    expect(within(dialog).getByText('Step 3 of 3')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuenow', '67')
    const button = within(dialog).getByRole('button', { name: 'Delete campaign and everything in it' })
    const input = within(dialog).getByLabelText(/Type Q3 Launch to confirm/)
    expect(button).toBeDisabled()
    await user.type(input, 'q3 launch')
    expect(button).toBeDisabled() // capital letters count
    await user.clear(input)
    await user.type(input, 'Q3 Launc')
    expect(button).toBeDisabled()
    await user.type(input, 'h')
    expect(button).toBeEnabled()
    expect(http.DELETE).not.toHaveBeenCalled()
  })

  it('deletes the campaign, moves to another one and opens the dashboard', async () => {
    const user = setup()
    const dialog = await toConfirm(user)
    await user.type(within(dialog).getByLabelText(/Type Q3 Launch to confirm/), 'Q3 Launch')
    await user.click(within(dialog).getByRole('button', { name: 'Delete campaign and everything in it' }))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
    expect(http.DELETE).toHaveBeenCalledTimes(1)
    expect(http.DELETE).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}', { params: { path: { campaign_id: 'c1' } } })
    expect(toast.success).toHaveBeenCalledWith('“Q3 Launch” was deleted.')
    expect(useCampaign.getState().campaignId).toBe('c2') // the one in view moved to what is left
    expect((client.getQueryData(['campaigns']) as Campaign[]).map((c) => c.id)).toEqual(['c2']) // gone from the list at once
  })

  it('leaves no campaign selected when it was the last one', async () => {
    const user = setup()
    client.setQueryData(['campaigns'], [campaign()])
    const dialog = await toConfirm(user)
    await user.type(within(dialog).getByLabelText(/Type Q3 Launch to confirm/), 'Q3 Launch')
    await user.click(within(dialog).getByRole('button', { name: 'Delete campaign and everything in it' }))
    await screen.findByText('Dashboard page')
    expect(useCampaign.getState().campaignId).toBeNull()
  })

  it('stays open and says nothing was removed when the server refuses', async () => {
    http.DELETE.mockResolvedValue({ error: { detail: 'Only an owner or PM can delete a campaign' } })
    const user = setup()
    const dialog = await toConfirm(user)
    await user.type(within(dialog).getByLabelText(/Type Q3 Launch to confirm/), 'Q3 Launch')
    await user.click(within(dialog).getByRole('button', { name: 'Delete campaign and everything in it' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Only an owner or PM can delete a campaign'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(useCampaign.getState().campaignId).toBe('c1')
    expect((client.getQueryData(['campaigns']) as Campaign[]).map((c) => c.id)).toEqual(['c1', 'c2'])
  })

  it('goes back a step, and starts over from the first when it is opened again', async () => {
    const user = setup()
    const dialog = await toConfirm(user)
    await user.type(within(dialog).getByLabelText(/Type Q3 Launch to confirm/), 'Q3')
    await user.click(within(dialog).getByRole('button', { name: 'Back' }))
    expect(await within(dialog).findByRole('heading', { name: 'Keep a copy first?' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const again = await open(user)
    expect(within(again).getByRole('heading', { name: 'What will be deleted' })).toBeInTheDocument()
    expect(within(again).getByText('Step 1 of 3')).toBeInTheDocument()
  })
})

describe('a campaign with nothing in it', () => {
  it('skips the copy step, because there is nothing to keep', async () => {
    const user = setup(campaign({ resources: 0, insights: 0, themes: 0 }))
    const dialog = await open(user)
    expect(within(dialog).getByText('Step 1 of 2')).toBeInTheDocument()
    expect(within(dialog).getByText('0 sources and their stored files')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }))
    expect(await within(dialog).findByRole('heading', { name: 'Type the name to delete it' })).toBeInTheDocument()
    expect(within(dialog).getByText('Step 2 of 2')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Keep a copy first?' })).not.toBeInTheDocument()
  })
})
