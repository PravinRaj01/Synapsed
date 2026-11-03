import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The role is not what these tests are about: they run as an owner. What a viewer sees is tested at the end of the file.
const role = vi.hoisted(() => ({ contribute: true, manage: true }))
vi.mock('@/lib/workspaces', async (original) => ({
  ...(await original<typeof import('@/lib/workspaces')>()),
  useCanContribute: () => role.contribute,
  useCanManage: () => role.manage,
}))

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

import { generationSummary, personaPatch, type Persona } from '@/lib/personas'
import { useCampaign } from '@/stores/campaign'
import Roadmap from './Roadmap'

const campaign = { id: 'c1', workspace_id: 'w1', name: 'Launch', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 9, themes: 1 }
const theme = { id: 't1', label: 'Exports', description: null, color: '#ec4899', frequency: 5, business_impact: 50, sentiment: 'negative', sentiment_counts: { positive: 0, neutral: 0, negative: 5 }, sentiment_net: -1, average_severity: 3, kinds: { pain_point: 5 }, sources: 3, segments: [], use_cases: [] }
const segments = [{ id: 's1', campaign_id: 'c1', name: 'Enterprise', tier: 'enterprise', weight: 3, description: null, resources: 2, insights: 6 }]

const persona = (over: Partial<Persona> = {}): Persona => ({
  id: 'p1', campaign_id: 'c1', segment_id: 's1', segment: 'Enterprise', tier: 'enterprise', name: 'The Month-End Reporter',
  description: 'Finance leads who close the books every month and need the numbers to match.',
  attributes: {
    generated: true, goals: ['Close the books faster'], frustrations: ['Exports time out'], behaviours: [], typical_use_cases: ['Monthly reporting'],
    quotes: [{ quote: 'it times out for our biggest entity', summary: 'Export times out', resource_id: 'r1', resource_title: 'Interview: finance lead', start_offset: 0, end_offset: 10 }],
    insight_count: 6, evidence_used: 6,
  },
  ...over,
})

let personas: Persona[]
function setup(list: Persona[] = [persona()], fail = false) {
  personas = list
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/campaigns/{campaign_id}/themes') return { data: [theme] }
    if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: segments }
    if (path === '/api/v1/resources/{resource_id}') return { data: { id: 'r1', campaign_id: 'c1', title: 'Interview: finance lead', source_type: 'transcript', source_url: null, language: 'en', status: 'approved', content: 'it times out for our biggest entity', summary: null, pii_redacted: true, pii_note: null, segment_id: null, segment: null, analyzed_at: null, created_at: '2026-10-24T00:00:00Z', highlights: [] } }
    if (path === '/api/v1/campaigns/{campaign_id}/personas') return fail ? { error: { detail: 'The server is waking up' } } : { data: personas }
    return { data: [] }
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/roadmap/personas']}>
        <Routes>
          <Route path="/roadmap/:view" element={<Roadmap />} />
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

describe('the personas tab', () => {
  it('shows each persona with its segment, sections and real quotes', async () => {
    setup()
    const card = await screen.findByRole('article', { name: 'Persona: The Month-End Reporter' })
    expect(within(card).getByText('Enterprise')).toBeInTheDocument() // the tier is not repeated when it is the segment's name
    expect(within(card).getByText('Written from 6 insights')).toBeInTheDocument()
    expect(within(card).getByText('Finance leads who close the books every month and need the numbers to match.')).toBeInTheDocument()
    expect(within(card).getByText('Close the books faster')).toBeInTheDocument()
    expect(within(card).getByText('Exports time out')).toBeInTheDocument()
    expect(within(card).queryByText('Behaviours')).not.toBeInTheDocument() // an empty section is not shown
    expect(within(card).getByText(/it times out for our biggest entity/)).toBeInTheDocument()
  })

  it('opens the source behind a quote', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Interview: finance lead' }))
    await waitFor(() => expect(http.GET.mock.calls.some((c) => c[0] === '/api/v1/resources/{resource_id}' && c[1].params.path.resource_id === 'r1')).toBe(true))
  })

  it('has an empty state that says what a segment needs', async () => {
    setup([])
    expect(await screen.findByText('No personas yet')).toBeInTheDocument()
    expect(screen.getByText(/at least two analysed insights/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate personas/ })).toBeInTheDocument()
  })

  it('generates, then lists what was written and explains the segments it skipped', async () => {
    http.POST.mockImplementation(async () => {
      personas = [persona()]
      return { data: { personas: [persona()], skipped: [{ segment: 'Free', reason: 'needs at least 2 analysed insights with quotes' }], failed: [{ segment: 'SME', error: 'The persona writer is unavailable or returned something unusable. Try again.' }] } }
    })
    const user = setup([])
    await user.click(await screen.findByRole('button', { name: /Generate personas/ }))
    expect(http.POST.mock.calls[0][0]).toBe('/api/v1/campaigns/{campaign_id}/personas/generate')
    await screen.findByRole('article', { name: 'Persona: The Month-End Reporter' })
    expect(toast.success).toHaveBeenCalledWith('Wrote 1 persona. 1 segment was skipped. 1 could not be written.')
    const notes = screen.getByLabelText('What was not written')
    expect(within(notes).getByText(/needs at least 2 analysed insights with quotes/)).toBeInTheDocument()
    expect(within(notes).getByRole('alert')).toHaveTextContent('SME')
    expect(screen.getByRole('button', { name: 'Generate again' })).toBeInTheDocument()
  })

  it('says so when nothing could be written, and when the request fails', async () => {
    http.POST.mockResolvedValueOnce({ data: { personas: [], skipped: [{ segment: 'Enterprise', reason: 'needs at least 2 analysed insights with quotes' }], failed: [] } })
    const user = setup([])
    await user.click(await screen.findByRole('button', { name: /Generate personas/ }))
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('No personas were written. 1 segment was skipped.'))
    http.POST.mockResolvedValueOnce({ error: { detail: 'Too many requests. Try again in a minute.' } })
    await user.click(screen.getByRole('button', { name: /Generate personas/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Too many requests. Try again in a minute.'))
  })

  it('adds a persona by hand, with or without a segment', async () => {
    http.POST.mockImplementation(async (_p: string, o: { body: { name: string; description: string; segment_id: string | null } }) => {
      personas = [persona({ id: 'p2', name: o.body.name, description: o.body.description, segment_id: o.body.segment_id, segment: 'Enterprise', attributes: { generated: false, goals: [], frustrations: [], behaviours: [], typical_use_cases: [], quotes: [], insight_count: null, evidence_used: null } })]
      return { data: personas[0] }
    })
    const user = setup([])
    await user.click(await screen.findByRole('button', { name: /Add by hand/ }))
    const form = screen.getByLabelText('Add a persona')
    const add = within(form).getByRole('button', { name: 'Add persona' })
    expect(add).toBeDisabled()
    await user.type(within(form).getByLabelText('Name', { exact: false }), 'The Night Cleaner')
    await user.type(within(form).getByLabelText('Description'), 'Cleans the bins before opening.')
    await user.selectOptions(within(form).getByLabelText('Customer segment'), 's1')
    await user.click(add)
    await waitFor(() => expect(http.POST).toHaveBeenCalled())
    expect(http.POST.mock.calls[0][1].body).toEqual({ name: 'The Night Cleaner', description: 'Cleans the bins before opening.', segment_id: 's1' })
    expect(await screen.findByText('Added by hand')).toBeInTheDocument()
  })

  it('edits a name and description, saving only what changed', async () => {
    http.PATCH.mockImplementation(async (_p: string, o: { body: { name?: string } }) => ({ data: persona({ name: o.body.name ?? 'x' }) }))
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Edit The Month-End Reporter' }))
    const name = screen.getByLabelText('Persona name')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.clear(name)
    await user.type(name, 'The Close Lead')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(http.PATCH).toHaveBeenCalledTimes(1))
    expect(http.PATCH.mock.calls[0][1].body).toEqual({ name: 'The Close Lead' })
    expect(await screen.findByRole('heading', { name: 'The Close Lead' })).toBeInTheDocument()
  })

  it('deletes only after asking', async () => {
    http.DELETE.mockResolvedValue({ response: { ok: true } })
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Delete The Month-End Reporter' }))
    expect(screen.getByText(/Generating again will write a new one/)).toBeInTheDocument()
    expect(http.DELETE).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    await user.click(screen.getByRole('button', { name: 'Delete The Month-End Reporter' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(http.DELETE).toHaveBeenCalledTimes(1))
    expect(http.DELETE.mock.calls[0][1].params.path.persona_id).toBe('p1')
    await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
  })

  it('offers a retry when the personas cannot be loaded', async () => {
    setup([], true)
    expect(await screen.findByText('The server is waking up')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('persona helpers', () => {
  it('reports only the changed fields, trimmed', () => {
    const p = persona()
    expect(personaPatch(p, { name: p.name, description: p.description })).toBeNull()
    expect(personaPatch(p, { name: '  The Close Lead ', description: p.description })).toEqual({ name: 'The Close Lead' })
    expect(personaPatch(p, { name: p.name, description: 'New text' })).toEqual({ description: 'New text' })
  })

  it('summarises a generation in a sentence', () => {
    expect(generationSummary({ personas: [persona(), persona()], skipped: [], failed: [] })).toBe('Wrote 2 personas.')
    expect(generationSummary({ personas: [], skipped: [{ segment: 'A', reason: 'r' }, { segment: 'B', reason: 'r' }], failed: [] })).toBe('No personas were written. 2 segments were skipped.')
  })
})

describe('what each role can do with personas', () => {
  afterEach(() => { role.contribute = true; role.manage = true })

  it('shows a viewer the personas with nothing to add, write, change or delete', async () => {
    role.contribute = false
    role.manage = false
    setup()
    expect(await screen.findByText('The Month-End Reporter')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add by hand/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Generate/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument()
  })

  it('lets a researcher do all of those', async () => {
    role.manage = false
    setup()
    await screen.findByText('The Month-End Reporter')
    expect(screen.getByRole('button', { name: /Add by hand/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate again/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Edit / })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Delete / })).toBeInTheDocument()
  })
})
