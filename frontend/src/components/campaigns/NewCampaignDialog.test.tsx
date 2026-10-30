import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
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
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { useCampaign } from '@/stores/campaign'
import { useNewCampaign } from '@/stores/newCampaign'
import { NewCampaignDialog } from './NewCampaignDialog'

const workspace = { id: 'w1', name: 'Acme', company: 'Acme', industry: 'SaaS', role: 'owner', campaigns: 1 }

function setup() {
  http.GET.mockImplementation(async (path: string) => (path === '/api/v1/workspaces' ? { data: [workspace] } : { data: [] }))
  http.POST.mockImplementation(async (path: string) => (path === '/api/v1/campaigns' ? { data: { id: 'c-new' } } : { data: { resources: 40, insights: 133, themes: 7, roadmap_items: 6 } }))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <NewCampaignDialog />
        <Routes>
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
          <Route path="/vault" element={<p>Vault page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

const show = () => useNewCampaign.getState().show()
const calls = (path: string) => http.POST.mock.calls.filter(([p]) => p === path)
const dialog = () => screen.getByRole('dialog')
const pick = (user: ReturnType<typeof userEvent.setup>, title: RegExp | string) => user.click(within(dialog()).getByRole('button', { name: title }))

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: null })
  useNewCampaign.setState({ open: false })
})

describe('the New campaign popup', () => {
  it('is closed until something opens it, then lists every template', async () => {
    setup()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    show()
    expect(await screen.findByRole('dialog', { name: 'Start a campaign' })).toBeInTheDocument()
    const names = within(screen.getByRole('list', { name: 'Campaign templates' })).getAllByRole('button').map((b) => b.querySelector('span:nth-of-type(2)')?.textContent)
    expect(names).toEqual(['Blank', 'B2B SaaS', 'Consumer app', 'E-commerce / retail', 'Marketplace / platform', 'Sample data: Ledgerly'])
  })

  it('fills in the name, goal and customer groups from the template, and lets them be changed', async () => {
    const user = setup()
    show()
    await screen.findByRole('dialog')
    await pick(user, /^Consumer app/)
    expect(await screen.findByRole('dialog', { name: 'Name your campaign' })).toBeInTheDocument()
    expect(screen.getByLabelText('Campaign name')).toHaveValue('Upgrade research')
    expect(screen.getByLabelText('What do you want to learn?')).toHaveValue('What stops free users from upgrading?')
    expect([1, 2, 3].map((i) => (screen.getByLabelText(`Segment ${i} name`) as HTMLInputElement).value)).toEqual(['Paying subscribers', 'Trial users', 'Free users'])
    expect([1, 2, 3].map((i) => (screen.getByLabelText(`Segment ${i} weight`) as HTMLInputElement).value)).toEqual(['3', '2', '1'])
  })

  it('creates the campaign with what is in the form, without the sample data, and opens the Vault', async () => {
    const user = setup()
    show()
    await screen.findByRole('dialog')
    await pick(user, /^B2B SaaS/)
    const name = await screen.findByLabelText('Campaign name')
    await user.clear(name)
    await user.type(name, 'Q4 churn')
    await user.click(screen.getByRole('button', { name: 'Create campaign' }))
    expect(await screen.findByText('Vault page')).toBeInTheDocument()
    const [[, init]] = calls('/api/v1/campaigns')
    expect(init.body).toEqual({
      workspace_id: 'w1', name: 'Q4 churn', goal: 'Why do teams churn, or stall after the trial?',
      segments: [{ name: 'Enterprise', tier: 'enterprise', weight: 3 }, { name: 'Mid-Market', tier: 'mid_market', weight: 2 }, { name: 'Self-serve', tier: 'free', weight: 1 }],
    })
    expect(calls('/api/v1/campaigns/{campaign_id}/demo')).toHaveLength(0)
    expect(toast.success).toHaveBeenCalledWith('Campaign created. Add your first sources.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useCampaign.getState().campaignId).toBe('c-new') // the new campaign is the one in view
  })

  it('also loads the sample data for the Ledgerly template and opens the dashboard', async () => {
    const user = setup()
    show()
    await screen.findByRole('dialog')
    await pick(user, /^Sample data: Ledgerly/)
    expect(screen.getByText(/also loads about forty invented/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create with sample data' }))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
    expect(calls('/api/v1/campaigns/{campaign_id}/demo')).toHaveLength(1)
    expect(calls('/api/v1/campaigns/{campaign_id}/demo')[0][1].params.path.campaign_id).toBe('c-new')
    expect(toast.success).toHaveBeenCalledWith('Sample data loaded. Have a look around.')
  })

  it('keeps the campaign and says so when the sample data did not load', async () => {
    http.POST.mockImplementation(async (path: string) => (path === '/api/v1/campaigns' ? { data: { id: 'c-new' } } : { error: { detail: 'The campaign already has data' } }))
    const user = setup()
    http.POST.mockImplementation(async (path: string) => (path === '/api/v1/campaigns' ? { data: { id: 'c-new' } } : { error: { detail: 'The campaign already has data' } }))
    show()
    await screen.findByRole('dialog')
    await pick(user, /^Sample data: Ledgerly/)
    await user.click(screen.getByRole('button', { name: 'Create with sample data' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your campaign is ready, but the sample data did not load: The campaign already has data'))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
  })

  it('asks for a name before it creates anything', async () => {
    const user = setup()
    show()
    await screen.findByRole('dialog')
    await pick(user, /^Blank/)
    expect(screen.getByLabelText('Campaign name')).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Create campaign' }))
    expect(await screen.findByText('Enter a campaign name')).toBeInTheDocument()
    expect(calls('/api/v1/campaigns')).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('stays open with the message when the campaign could not be created', async () => {
    const user = setup()
    http.POST.mockImplementation(async () => ({ error: { detail: 'Workspace not found' } }))
    show()
    await screen.findByRole('dialog')
    await pick(user, /^Marketplace/)
    await user.click(screen.getByRole('button', { name: 'Create campaign' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Workspace not found'))
    expect(screen.getByRole('dialog', { name: 'Name your campaign' })).toBeInTheDocument()
  })

  it('goes back to the templates, and starts there again each time it opens', async () => {
    const user = setup()
    show()
    await screen.findByRole('dialog')
    await pick(user, /^E-commerce/)
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    expect(screen.getByRole('dialog', { name: 'Start a campaign' })).toBeInTheDocument()
    await pick(user, /^Consumer app/)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    show()
    expect(await screen.findByRole('dialog', { name: 'Start a campaign' })).toBeInTheDocument()
  })
})
