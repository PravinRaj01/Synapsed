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

type User = ReturnType<typeof userEvent.setup>
const show = () => useNewCampaign.getState().show()
const calls = (path: string) => http.POST.mock.calls.filter(([p]) => p === path)
const dialog = () => screen.getByRole('dialog')
const pick = (user: User, title: RegExp | string) => user.click(within(dialog()).getByRole('button', { name: title }))
const progress = () => screen.getByRole('progressbar', { name: 'Campaign setup progress' })

async function open() {
  const user = setup()
  show()
  await screen.findByRole('dialog')
  return user
}
/** Through both layers to the details: a kind of product, then a stage. */
async function toDetails(user: User, product: RegExp, stage: RegExp) {
  await pick(user, product)
  await screen.findByRole('dialog', { name: 'Where is your product right now?' })
  await pick(user, stage)
  await screen.findByRole('dialog', { name: 'Check and create' })
}

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: null })
  useNewCampaign.setState({ open: false })
})

describe('the New campaign popup, first layer: the kind of product', () => {
  it('is closed until something opens it, then lists the four kinds, Blank and the sample data', async () => {
    setup()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    show()
    expect(await screen.findByRole('dialog', { name: 'Start a campaign' })).toBeInTheDocument()
    const names = within(screen.getByRole('list', { name: 'Product types' })).getAllByRole('button').map((b) => b.querySelector('span:nth-of-type(2)')?.textContent)
    expect(names).toEqual(['B2B SaaS', 'Consumer app', 'E-commerce / retail', 'Marketplace / platform', 'Blank', 'Sample data: Ledgerly'])
  })

  it('says what to do and what happens next, and shows where you are', async () => {
    await open()
    expect(screen.getByText(/Pick the kind of product you are researching\. It sets up your customer groups\. Next you choose what you want to learn\./)).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuenow', '0')
  })
})

describe('second layer: the stage', () => {
  it('lists the seven stages after a kind of product, one step further along', async () => {
    const user = await open()
    await pick(user, /^B2B SaaS/)
    expect(await screen.findByRole('dialog', { name: 'Where is your product right now?' })).toBeInTheDocument()
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuenow', '33')
    const titles = within(screen.getByRole('list', { name: 'Research stages' })).getAllByRole('button').map((b) => b.querySelector('span:nth-of-type(2)')?.textContent)
    expect(titles).toEqual(['Idea or prototype', 'Pre-launch or beta', 'Launch', 'Upgrade or new version', 'Ongoing improvement', 'Churn or retention', 'Support pain points'])
    expect(screen.getByText(/Pick where B2B SaaS is right now/)).toBeInTheDocument()
  })

  it('goes back to the kinds of product', async () => {
    const user = await open()
    await pick(user, /^Consumer app/)
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    expect(screen.getByRole('dialog', { name: 'Start a campaign' })).toBeInTheDocument()
  })
})

describe('the details', () => {
  it('fills in the name, the question for those people, and the customer groups, and lists what to bring in', async () => {
    const user = await open()
    await toDetails(user, /^E-commerce/, /^Churn or retention/)
    expect(screen.getByText('Step 3 of 3')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuenow', '67')
    expect(screen.getByLabelText('Campaign name')).toHaveValue('Churn research')
    expect(screen.getByLabelText('What do you want to learn?')).toHaveValue('Why do shoppers leave or stop coming back?')
    expect([1, 2, 3].map((i) => (screen.getByLabelText(`Segment ${i} name`) as HTMLInputElement).value)).toEqual(['Repeat buyers', 'Wholesale buyers', 'First-time buyers']) // aria labels are per segment
    const bring = within(screen.getByRole('region', { name: 'Bring in next' })).getAllByRole('listitem').map((li) => li.textContent)
    expect(bring).toEqual(['Cancellation or exit surveys', 'Interviews', 'Support tickets'])
  })

  it('groups the form into named regions', async () => {
    const user = await open()
    await toDetails(user, /^B2B SaaS/, /^Launch/)
    for (const name of ['About the campaign', 'Customer segments', 'Bring in next']) expect(screen.getByRole('region', { name })).toBeInTheDocument()
  })

  it('names the button for what happens, and creates with what is in the form, without sample data', async () => {
    const user = await open()
    await toDetails(user, /^B2B SaaS/, /^Launch/)
    const name = screen.getByLabelText('Campaign name')
    await user.clear(name)
    await user.type(name, 'January launch')
    await user.click(screen.getByRole('button', { name: 'Create campaign and open the Vault' }))
    expect(await screen.findByText('Vault page')).toBeInTheDocument()
    const [[, init]] = calls('/api/v1/campaigns')
    expect(init.body).toEqual({
      workspace_id: 'w1', name: 'January launch', goal: 'What did customers say about the launch?',
      segments: [{ name: 'Enterprise', tier: 'enterprise', weight: 3 }, { name: 'Mid-Market', tier: 'mid_market', weight: 2 }, { name: 'Self-serve', tier: 'free', weight: 1 }],
    })
    expect(calls('/api/v1/campaigns/{campaign_id}/demo')).toHaveLength(0)
    expect(toast.success).toHaveBeenCalledWith('Campaign created. Add your first sources.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useCampaign.getState().campaignId).toBe('c-new')
  })

  it('goes back to the stage, keeping the kind of product', async () => {
    const user = await open()
    await toDetails(user, /^Marketplace/, /^Idea/)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('dialog', { name: 'Where is your product right now?' })).toBeInTheDocument()
    await pick(user, /^Support pain points/)
    expect(await screen.findByLabelText('Segment 1 name')).toHaveValue('Top sellers') // still a marketplace
    expect(screen.getByLabelText('Campaign name')).toHaveValue('Support pain points')
  })
})

describe('Blank and the sample data skip the stage', () => {
  it('Blank goes straight to the details: step 2 of 2, nothing filled in but the usual groups', async () => {
    const user = await open()
    await pick(user, /^Blank/)
    expect(await screen.findByRole('dialog', { name: 'Check and create' })).toBeInTheDocument()
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument()
    expect(screen.getByLabelText('Campaign name')).toHaveValue('')
    expect(screen.getByLabelText('Segment 1 name')).toHaveValue('Enterprise')
    expect(screen.queryByRole('region', { name: 'Bring in next' })).not.toBeInTheDocument() // nothing suggested for a blank start
  })

  it('asks for a name before it creates anything', async () => {
    const user = await open()
    await pick(user, /^Blank/)
    await user.click(await screen.findByRole('button', { name: 'Create campaign and open the Vault' }))
    expect(await screen.findByText('Enter a campaign name')).toBeInTheDocument()
    expect(calls('/api/v1/campaigns')).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('the sample data says what it does, loads the demo and opens the dashboard', async () => {
    const user = await open()
    await pick(user, /^Sample data: Ledgerly/)
    expect(await screen.findByText(/loads about forty invented, already-analysed sources into a new campaign, and opens the dashboard/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create with sample data and open the dashboard' }))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
    expect(calls('/api/v1/campaigns/{campaign_id}/demo')).toHaveLength(1)
    expect(calls('/api/v1/campaigns/{campaign_id}/demo')[0][1].params.path.campaign_id).toBe('c-new')
    expect(toast.success).toHaveBeenCalledWith('Sample data loaded. Have a look around.')
  })

  it('keeps the campaign and says so when the sample data did not load', async () => {
    const user = await open()
    http.POST.mockImplementation(async (path: string) => (path === '/api/v1/campaigns' ? { data: { id: 'c-new' } } : { error: { detail: 'The campaign already has data' } }))
    await pick(user, /^Sample data: Ledgerly/)
    await user.click(await screen.findByRole('button', { name: 'Create with sample data and open the dashboard' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your campaign is ready, but the sample data did not load: The campaign already has data'))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
  })
})

describe('problems and starting over', () => {
  it('stays open with the message when the campaign could not be created', async () => {
    const user = await open()
    await toDetails(user, /^Consumer app/, /^Ongoing improvement/)
    http.POST.mockImplementation(async () => ({ error: { detail: 'Workspace not found' } }))
    await user.click(screen.getByRole('button', { name: 'Create campaign and open the Vault' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Workspace not found'))
    expect(screen.getByRole('dialog', { name: 'Check and create' })).toBeInTheDocument()
  })

  it('starts at the first step again each time it opens', async () => {
    const user = await open()
    await toDetails(user, /^Consumer app/, /^Launch/)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    show()
    expect(await screen.findByRole('dialog', { name: 'Start a campaign' })).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
  })
})
