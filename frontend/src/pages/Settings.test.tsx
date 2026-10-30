import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }))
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

const base = { available: true, status: 'not_connected', can_manage: true, site_name: null, site_url: null, project_key: null, project_name: null, issue_type: null }
const connected = { ...base, status: 'connected', site_name: 'Acme', site_url: 'https://acme.atlassian.net', project_key: 'SYN', project_name: 'Synapsed', issue_type: 'Task' }
let jira: Record<string, unknown>
const notionBase = { available: true, status: 'not_connected', can_manage: true, workspace_name: null, page_title: null }
const notionConnected = { ...notionBase, status: 'connected', workspace_name: 'Acme Notion', page_title: 'Product docs' }
let notion: Record<string, unknown>
let notionPages: typeof NOTION_PAGES
let workspaceRole = 'owner'
const NOTION_PAGES = [{ id: 'pg-1', title: 'Product docs', url: 'https://notion.so/pg-1' }, { id: 'pg-2', title: 'Research notes', url: 'https://notion.so/pg-2' }]

function setup(state: Record<string, unknown> | null, url = '/settings/integrations') {
  jira = state as never
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns') return { data: [{ id: 'c1', workspace_id: 'w1', name: 'Research', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 2, staged: 0, insights: 3, themes: 1 }] }
    if (path === '/api/v1/workspaces') return { data: [{ id: 'w1', name: 'Acme', company: 'Acme', industry: 'SaaS', domain: null, target_audience: null, owner_role: null, role: workspaceRole, campaigns: 1 }] }
    if (path === '/api/v1/workspaces/{workspace_id}/integrations') return jira ? { data: { jira, notion } } : { error: { detail: 'The server is waking up' } }
    if (path === '/api/v1/workspaces/{workspace_id}/integrations/notion/pages') return { data: notionPages }
    if (path === '/api/v1/workspaces/{workspace_id}/integrations/jira/sites') return { data: [{ id: 's1', name: 'Acme', url: 'https://acme.atlassian.net' }, { id: 's2', name: 'Beta', url: 'https://beta.atlassian.net' }] }
    if (path === '/api/v1/workspaces/{workspace_id}/integrations/jira/projects') return { data: [{ key: 'SYN', name: 'Synapsed' }, { key: 'OPS', name: 'Ops' }] }
    if (path === '/api/v1/workspaces/{workspace_id}/integrations/jira/projects/{project_key}/issue-types') return { data: [{ id: '1', name: 'Bug' }, { id: '2', name: 'Task' }] }
    return { data: [] }
  })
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
  notion = notionBase
  notionPages = NOTION_PAGES
  workspaceRole = 'owner'
})

describe('Settings: Jira', () => {
  it('says so when the server has no Atlassian app', async () => {
    setup({ ...base, available: false })
    expect(await screen.findByText(/not set up on this server/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect Jira' })).not.toBeInTheDocument()
  })

  it('lets an owner or PM start the Atlassian sign-in', async () => {
    http.POST.mockResolvedValue({ data: { url: 'https://auth.atlassian.com/authorize?x=1' } })
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, origin: 'https://synapsed.example', assign })
    const user = setup(base)
    await user.click(await screen.findByRole('button', { name: 'Connect Jira' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://auth.atlassian.com/authorize?x=1'))
    expect(http.POST.mock.calls[0][0]).toBe('/api/v1/workspaces/{workspace_id}/integrations/jira/connect')
    expect(http.POST.mock.calls[0][1].body).toEqual({ origin: 'https://synapsed.example' })
    vi.unstubAllGlobals()
  })

  it('tells other members to ask an owner or PM', async () => {
    setup({ ...base, can_manage: false })
    expect(await screen.findByText(/Ask an owner or PM/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect Jira' })).not.toBeInTheDocument()
  })

  it('asks which site to use when the account has several', async () => {
    http.PUT.mockResolvedValue({ data: { ...base, status: 'needs_project', site_name: 'Beta' } })
    const user = setup({ ...base, status: 'needs_site' })
    await user.selectOptions(await screen.findByLabelText('Jira site'), 's2')
    await user.click(screen.getByRole('button', { name: 'Use this site' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalled())
    expect(http.PUT.mock.calls[0][1].body).toEqual({ cloud_id: 's2' })
    expect(await screen.findByLabelText('Project')).toBeInTheDocument() // the next step shows at once
  })

  it('chooses the project and issue type, defaulting to Task', async () => {
    http.PUT.mockResolvedValue({ data: connected })
    const user = setup({ ...base, status: 'needs_project', site_name: 'Acme' })
    await user.selectOptions(await screen.findByLabelText('Project'), 'SYN')
    await waitFor(() => expect(screen.getByLabelText('Issue type')).toHaveValue('Task'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalled())
    expect(http.PUT.mock.calls[0][1].body).toEqual({ project_key: 'SYN', issue_type: 'Task' })
    expect(await screen.findByText('Connected')).toBeInTheDocument()
  })

  it('shows where PRDs go and disconnects only after asking', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = setup(connected)
    expect(await screen.findByText(/Synapsed \(SYN\)/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(http.DELETE).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    jira = base
    await user.click(screen.getByRole('button', { name: 'Yes, disconnect' }))
    await waitFor(() => expect(http.DELETE).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Jira disconnected.'))
    expect(await screen.findByRole('button', { name: 'Connect Jira' })).toBeInTheDocument()
  })

  it('explains each section in a column beside it', async () => {
    setup({ ...connected }, '/settings/campaign')
    expect(await screen.findByRole('complementary', { name: 'What a weight does' })).toHaveTextContent(/severity \(1 to 5\) times its group/)
  })

  it('explains the workspace and integrations sections too', async () => {
    setup({ ...connected }, '/settings/workspace')
    expect(await screen.findByRole('complementary', { name: 'About your workspace' })).toBeInTheDocument()
  })

  it('does not offer changes to members who cannot manage it', async () => {
    setup({ ...connected, can_manage: false })
    await screen.findByText(/Synapsed \(SYN\)/)
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change project' })).not.toBeInTheDocument()
  })

  it('asks for a reconnect when Atlassian dropped the grant', async () => {
    setup({ ...base, status: 'reconnect' })
    expect(await screen.findByRole('button', { name: 'Reconnect Jira' })).toBeInTheDocument()
    expect(screen.getByText('Needs reconnecting')).toBeInTheDocument()
  })

  it('reports how the Atlassian sign-in went, once', async () => {
    setup(connected, '/settings/integrations?jira=connected&workspace=w1')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Atlassian is connected.'))
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('explains a cancelled sign-in', async () => {
    setup(base, '/settings/integrations?jira=cancelled')
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('cancelled')))
  })

  it('says what went wrong when the status cannot be loaded', async () => {
    setup(null)
    expect((await screen.findAllByText(/waking up/)).length).toBeGreaterThan(0) // each card says so
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0)
  })
})

describe('Settings: Notion', () => {
  it('says so when the server has no Notion integration', async () => {
    notion = { ...notionBase, available: false }
    setup(connected)
    expect(await screen.findByText(/Notion is not set up on this server/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect Notion' })).not.toBeInTheDocument()
  })

  it('lets an owner or PM start the Notion sign-in', async () => {
    http.POST.mockResolvedValue({ data: { url: 'https://api.notion.com/v1/oauth/authorize?x=1' } })
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, origin: 'https://synapsed.example', assign })
    const user = setup(connected)
    await user.click(await screen.findByRole('button', { name: 'Connect Notion' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://api.notion.com/v1/oauth/authorize?x=1'))
    expect(http.POST.mock.calls[0][0]).toBe('/api/v1/workspaces/{workspace_id}/integrations/notion/connect')
    expect(http.POST.mock.calls[0][1].body).toEqual({ origin: 'https://synapsed.example' })
    vi.unstubAllGlobals()
  })

  it('tells other members to ask an owner or PM', async () => {
    notion = { ...notionBase, can_manage: false }
    setup(connected)
    expect(await screen.findByText(/Ask an owner or PM of this workspace to connect Notion/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect Notion' })).not.toBeInTheDocument()
  })

  it('lists the shared pages and saves the one chosen', async () => {
    notion = { ...notionBase, status: 'needs_page', workspace_name: 'Acme Notion' }
    http.PUT.mockResolvedValue({ data: notionConnected })
    const user = setup(connected)
    await screen.findByText(/Choose the page new pages go under/)
    await user.click(await screen.findByRole('radio', { name: 'Research notes' }))
    await user.click(screen.getByRole('button', { name: 'Use this page' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalled())
    expect(http.PUT.mock.calls[0][0]).toBe('/api/v1/workspaces/{workspace_id}/integrations/notion/target')
    expect(http.PUT.mock.calls[0][1].body).toEqual({ page_id: 'pg-2' })
    expect(await screen.findByText(/PRDs and the report are sent to/)).toBeInTheDocument() // the next state shows at once
  })

  it('searches the pages by title', async () => {
    notion = { ...notionBase, status: 'needs_page', workspace_name: 'Acme Notion' }
    const user = setup(connected)
    await user.type(await screen.findByLabelText('Find a page'), 'research')
    await waitFor(() => expect(http.GET.mock.calls.some((c) => String(c[0]).endsWith('/notion/pages') && c[1].params.query.q === 'research')).toBe(true))
  })

  it('explains what to do when Notion shares no pages', async () => {
    notion = { ...notionBase, status: 'needs_page', workspace_name: 'Acme Notion' }
    notionPages = []
    setup(connected)
    expect(await screen.findByText(/Synapsed cannot see any page yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect again to pick pages' })).toBeInTheDocument()
  })

  it('offers to reconnect when Notion refuses the page list because the grant was lost', async () => {
    notion = { ...notionBase, status: 'needs_page', workspace_name: 'Acme Notion' }
    const standard = http.GET.getMockImplementation()
    const user = setup(connected)
    await screen.findByText(/Choose the page new pages go under/)
    // the server marked the connection when Notion said no; the page list then fails and the card looks again
    http.GET.mockImplementation(async (path: string, ...rest: unknown[]) => {
      if (path.endsWith('/notion/pages')) return { error: { detail: 'Reconnect Notion in Settings' } }
      if (path === '/api/v1/workspaces/{workspace_id}/integrations') return { data: { jira, notion: { ...notionBase, status: 'reconnect' } } }
      return standard ? standard(path, ...rest) : { data: [] }
    })
    await user.type(screen.getByLabelText('Find a page'), 'x')
    expect(await screen.findByRole('button', { name: 'Reconnect Notion' })).toBeInTheDocument()
  })

  it('shows where pages go and disconnects only after asking', async () => {
    notion = notionConnected
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = setup(connected)
    expect(await screen.findByText(/PRDs and the report are sent to/)).toBeInTheDocument()
    expect(screen.getAllByText('Connected')).toHaveLength(2) // Jira and Notion
    await user.click(screen.getAllByRole('button', { name: 'Disconnect' })[1])
    expect(http.DELETE).not.toHaveBeenCalled()
    notion = notionBase
    await user.click(screen.getByRole('button', { name: 'Yes, disconnect' }))
    await waitFor(() => expect(http.DELETE.mock.calls[0][0]).toBe('/api/v1/workspaces/{workspace_id}/integrations/notion'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Notion disconnected.'))
    expect(await screen.findByRole('button', { name: 'Connect Notion' })).toBeInTheDocument()
  })

  it('does not offer changes to members who cannot manage it', async () => {
    notion = { ...notionConnected, can_manage: false }
    setup({ ...connected, can_manage: false })
    await screen.findByText(/PRDs and the report are sent to/)
    expect(screen.queryByRole('button', { name: 'Change page' })).not.toBeInTheDocument()
  })

  it('asks for a reconnect when Notion dropped the grant', async () => {
    notion = { ...notionBase, status: 'reconnect' }
    setup(connected)
    expect(await screen.findByRole('button', { name: 'Reconnect Notion' })).toBeInTheDocument()
  })

  it('reports how the Notion sign-in went, once', async () => {
    notion = notionConnected
    setup(connected, '/settings/integrations?notion=connected&workspace=w1')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Notion is connected.'))
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('explains a cancelled Notion sign-in', async () => {
    setup(connected, '/settings/integrations?notion=cancelled')
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('Notion sign-in was cancelled')))
  })
})

describe('Settings: deleting the campaign', () => {
  it('shows an owner the delete card under the campaign settings', async () => {
    setup(connected, '/settings/campaign')
    expect(await screen.findByRole('heading', { name: 'Delete this campaign' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete campaign…' })).toBeInTheDocument()
  })

  it('shows a product manager the same', async () => {
    workspaceRole = 'pm'
    setup(connected, '/settings/campaign')
    expect(await screen.findByRole('heading', { name: 'Delete this campaign' })).toBeInTheDocument()
  })

  it('does not show it to a researcher or a viewer, who cannot delete a campaign', async () => {
    for (const role of ['researcher', 'viewer']) {
      workspaceRole = role
      setup(connected, '/settings/campaign')
      await screen.findByRole('heading', { name: 'Campaign' })
      expect(screen.queryByRole('heading', { name: 'Delete this campaign' })).not.toBeInTheDocument()
      cleanup()
    }
  })

  it('does not show it on the other settings pages', async () => {
    setup(connected, '/settings/workspace')
    await screen.findByRole('heading', { name: 'Workspace' })
    expect(screen.queryByRole('heading', { name: 'Delete this campaign' })).not.toBeInTheDocument()
  })
})
