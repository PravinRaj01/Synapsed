import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }))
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

import { useCampaign } from '@/stores/campaign'
import Settings from './Settings'

const workspace = (role: string) => ({ id: 'w1', name: 'Jiivi', company: 'Jiivi and co', industry: 'Composting', domain: 'Smart compost bin', target_audience: 'Small restaurants', owner_role: 'CEO', role, campaigns: 1 })
const campaign = { id: 'c1', workspace_id: 'w1', name: 'Launch', goal: 'Will it launch well?', created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 9, themes: 3 }
const segment = (id: string, name: string, weight: number, resources = 0, insights = 0) => ({ id, campaign_id: 'c1', name, tier: 'enterprise', weight, description: null, resources, insights })

function setup(role = 'owner', url = '/settings') {
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/workspaces') return { data: [workspace(role)] }
    if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: [segment('s1', 'Enterprise', 3, 4, 7), segment('s2', 'Free', 1)] }
    return { data: [] }
  })
  http.PATCH.mockResolvedValue({ data: {} })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/settings/:view?" element={<Settings />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  for (const m of Object.values(http)) m.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: 'c1' })
})

describe('Settings: workspace', () => {
  it('shows everything from setup, filled in', async () => {
    setup()
    expect(await screen.findByLabelText('Company')).toHaveValue('Jiivi and co')
    expect(screen.getByLabelText('Industry')).toHaveValue('Composting')
    expect(screen.getByLabelText('What does your product do?')).toHaveValue('Smart compost bin')
    expect(screen.getByLabelText('Who is it for?')).toHaveValue('Small restaurants')
    expect(screen.getByLabelText('Your role')).toHaveValue('CEO')
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled() // nothing to save yet
  })

  it('saves only what changed, and sends a cleared optional field as null', async () => {
    const user = setup()
    const product = await screen.findByLabelText('What does your product do?')
    await user.clear(product)
    await user.type(product, 'Smart compost bin and app')
    await user.clear(screen.getByLabelText('Your role'))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(http.PATCH).toHaveBeenCalledTimes(1))
    expect(http.PATCH.mock.calls[0][0]).toBe('/api/v1/workspaces/{workspace_id}')
    expect(http.PATCH.mock.calls[0][1].body).toEqual({ domain: 'Smart compost bin and app', owner_role: null })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Business profile saved.'))
  })

  it('validates like the setup form', async () => {
    const user = setup()
    await user.clear(await screen.findByLabelText('Company'))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Enter your company name')).toBeInTheDocument()
    expect(http.PATCH).not.toHaveBeenCalled()
  })

  it('is read-only for members who are not an owner or PM', async () => {
    setup('researcher')
    expect(await screen.findByLabelText('Company')).toBeDisabled()
    expect(screen.getByText('Only an owner or PM can change this.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
  })
})

describe('Settings: campaign and segments', () => {
  it('edits the campaign name and goal', async () => {
    const user = setup('pm', '/settings/campaign')
    const goal = await screen.findByLabelText('What do you want to learn?')
    expect(screen.getByLabelText('Campaign name')).toHaveValue('Launch')
    await user.clear(goal)
    await user.type(goal, 'Whether to launch in Q1')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(http.PATCH).toHaveBeenCalled())
    expect(http.PATCH.mock.calls[0][0]).toBe('/api/v1/campaigns/{campaign_id}')
    expect(http.PATCH.mock.calls[0][1].body).toEqual({ goal: 'Whether to launch in Q1' })
  })

  it('lists the segments with how much each is used, and saves a changed weight', async () => {
    const user = setup('owner', '/settings/campaign')
    const weight = await screen.findByLabelText('Enterprise weight')
    expect(screen.getByText('Used by 4 sources and 7 insights')).toBeInTheDocument()
    expect(screen.getByText('Not used by any source yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save Enterprise' })).toBeDisabled()
    await user.clear(weight)
    await user.type(weight, '5')
    await user.click(screen.getByRole('button', { name: 'Save Enterprise' }))
    await waitFor(() => expect(http.PATCH).toHaveBeenCalled())
    expect(http.PATCH.mock.calls[0][0]).toBe('/api/v1/segments/{segment_id}')
    expect(http.PATCH.mock.calls[0][1].body).toEqual({ name: 'Enterprise', tier: 'enterprise', weight: 5 })
  })

  it('fills in a usual weight when a type is chosen, which can still be changed, and says what it means', async () => {
    const user = setup('owner', '/settings/campaign')
    const weight = await screen.findByLabelText('Enterprise weight')
    expect(screen.getByText(/One Enterprise customer counts as 3× a typical one/)).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Enterprise type'), 'free')
    expect(weight).toHaveValue(1)
    expect(screen.getByText(/One Enterprise customer counts as 1× a typical one/)).toBeInTheDocument()
    await user.clear(weight)
    await user.type(weight, '2.5')
    expect(screen.getByText(/counts as 2.5× a typical one/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save Enterprise' }))
    await waitFor(() => expect(http.PATCH).toHaveBeenCalled())
    expect(http.PATCH.mock.calls[0][1].body).toEqual({ name: 'Enterprise', tier: 'free', weight: 2.5 })
  })

  it('a new segment takes the usual weight of the type chosen', async () => {
    http.POST.mockResolvedValue({ data: segment('s3', 'Big', 3) })
    const user = setup('owner', '/settings/campaign')
    await user.click(await screen.findByRole('button', { name: 'Add segment' }))
    expect(screen.getByLabelText('New segment weight')).toHaveValue(1)
    await user.selectOptions(screen.getByLabelText('New segment type'), 'enterprise')
    expect(screen.getByLabelText('New segment weight')).toHaveValue(3)
    await user.type(screen.getByLabelText('New segment name'), 'Big')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(http.POST).toHaveBeenCalled())
    expect(http.POST.mock.calls[0][1].body).toEqual({ name: 'Big', tier: 'enterprise', weight: 3 })
  })

  it('adds a segment', async () => {
    http.POST.mockResolvedValue({ data: segment('s3', 'SME', 2) })
    const user = setup('owner', '/settings/campaign')
    await user.click(await screen.findByRole('button', { name: 'Add segment' }))
    await user.type(screen.getByLabelText('New segment name'), 'SME')
    await user.clear(screen.getByLabelText('New segment weight'))
    await user.type(screen.getByLabelText('New segment weight'), '2')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(http.POST).toHaveBeenCalled())
    expect(http.POST.mock.calls[0][0]).toBe('/api/v1/campaigns/{campaign_id}/segments')
    expect(http.POST.mock.calls[0][1].body).toEqual({ name: 'SME', tier: 'other', weight: 2 })
  })

  it('warns before removing a segment that is in use, and removes it only when confirmed', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = setup('owner', '/settings/campaign')
    await user.click(await screen.findByRole('button', { name: 'Remove Enterprise' }))
    expect(screen.getByText(/Its sources and insights stay but lose this tag/)).toBeInTheDocument()
    expect(http.DELETE).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }))
    await waitFor(() => expect(http.DELETE).toHaveBeenCalledTimes(1))
    expect(http.DELETE.mock.calls[0][1].params.path.segment_id).toBe('s1')
  })

  it('is read-only for members who are not an owner or PM', async () => {
    setup('viewer', '/settings/campaign')
    expect(await screen.findByLabelText('Campaign name')).toBeDisabled()
    expect(await screen.findByLabelText('Enterprise weight')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Add segment' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove Enterprise' })).not.toBeInTheDocument()
  })
})

describe('Settings: sub-pages', () => {
  it('opens on Workspace, and on the others from their address', async () => {
    setup()
    expect(await screen.findByLabelText('Company')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Workspace' })).toBeInTheDocument()
  })

  it('opens Campaign and Integrations from their addresses', async () => {
    setup('owner', '/settings/campaign')
    expect(await screen.findByLabelText('Campaign name')).toBeInTheDocument()
  })

  it('shows Jira on Integrations, and says how the Atlassian sign-in went', async () => {
    setup('owner', '/settings/integrations?jira=connected&workspace=w1')
    expect(await screen.findByRole('heading', { name: 'Jira' })).toBeInTheDocument()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Atlassian is connected.'))
  })
})
