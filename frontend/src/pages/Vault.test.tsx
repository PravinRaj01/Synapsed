import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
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

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string; status?: number } }>) => {
    const r = await call
    if (r.error) {
      const { ApiError } = await import('@/lib/errors')
      throw new ApiError(r.error.status ?? 400, r.error.detail ?? 'failed')
    }
    return r.data
  },
  unwrapEmpty: async (call: Promise<{ error?: { detail?: string; status?: number } }>) => {
    const r = await call
    if (r.error) {
      const { ApiError } = await import('@/lib/errors')
      throw new ApiError(r.error.status ?? 400, r.error.detail ?? 'failed')
    }
  },
}))
const stream = vi.hoisted(() => ({ postStream: vi.fn() }))
vi.mock('@/lib/sse', () => stream)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { runForEach } from '@/lib/vault'
import { useAnalysisRuns } from '@/stores/analysisRun'
import { useCampaign } from '@/stores/campaign'
import Vault from './Vault'

const campaign = { id: 'c1', workspace_id: 'w1', name: 'Enterprise churn', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 4, staged: 2, insights: 0, themes: 0 }
const source = (id: string, patch: Record<string, unknown> = {}) => ({
  id, title: `Source ${id}`, source_type: 'transcript', source_url: null, language: 'en', status: 'staged', pii_redacted: true, pii_note: null,
  summary: `Summary of ${id}`, created_at: new Date().toISOString(), chars: 1200, segment_id: null, segment: null, analyzed_at: null, chunk_count: 0, duplicate_of: null, duplicate_title: null, similarity: null, quality: 100, quality_notes: [], ...patch,
})
const segments = [{ id: 's1', campaign_id: 'c1', name: 'Enterprise', tier: 'enterprise', weight: 3, description: null, resources: 0, insights: 0 }]

let sources: ReturnType<typeof source>[]

/** `get` answers any other GET first (return undefined to leave it to the defaults). */
function setup(list = sources, get?: (path: string) => unknown) {
  sources = list
  http.GET.mockImplementation(async (path: string) => {
    const answer = get?.(path)
    if (answer !== undefined) return answer
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/resources') return { data: sources }
    if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: segments }
    if (path === '/api/v1/campaigns/{campaign_id}/themes') return { data: [] }
    return { data: {} }
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Vault />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

async function* oneRun() {
  yield { event: 'run', data: { run_id: 'r1' } }
  yield { event: 'summary', data: { selected: 1, analysed: 1, insights: 2, themed: 2, new_themes: 0, roadmap_created: 0, roadmap_updated: 0, failed: 0, errors: [], remaining: 0 } }
}

const posts = (path: string) => http.POST.mock.calls.filter(([p]) => p === path)

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
  http.PATCH.mockReset()
  http.DELETE.mockReset()
  stream.postStream.mockReset()
  window.scrollTo = vi.fn()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: 'c1' })
  useAnalysisRuns.getState().stop('c1') // runs outlive the page, so one test's run must not carry into the next
  useAnalysisRuns.setState({ runs: {} })
})

describe('the source list', () => {
  const mixed = () => [
    source('a', { status: 'staged', title: 'Interview: finance lead' }),
    source('b', { status: 'approved', title: 'Support ticket 4821', source_type: 'ticket', segment: 'Free', analyzed_at: '2026-10-24T00:00:00Z' }),
    source('c', { status: 'approved', title: 'NPS comments', source_type: 'survey' }),
    source('d', { status: 'rejected', title: 'Spam page', source_type: 'web_scrape' }),
  ]

  it('says it is loading, then lists sources with their status in words', async () => {
    setup(mixed())
    expect(await screen.findByText('Interview: finance lead')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'All 4' })).toBeInTheDocument()
    const row = screen.getByText('Support ticket 4821').closest('tr')!
    expect(within(row).getByText('Approved')).toBeInTheDocument()
    expect(within(row).getByText('Analysed')).toBeInTheDocument()
    expect(within(row).getByText('Free')).toBeInTheDocument()
    expect(within(screen.getByText('NPS comments').closest('tr')!).getByText('Not analysed yet')).toBeInTheDocument()
  })

  it('filters by status and by a search, and offers to clear when nothing matches', async () => {
    const user = setup(mixed())
    await screen.findByText('Interview: finance lead')
    await user.click(screen.getByRole('tab', { name: /^Approved 2/ }))
    expect(screen.queryByText('Interview: finance lead')).not.toBeInTheDocument()
    expect(screen.getByText('NPS comments')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Search sources'), 'zzz')
    expect(screen.getByText(/No sources match/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByText('Interview: finance lead')).toBeInTheDocument()
  })

  it('groups the sources into collections with counts, and shows one at a time', async () => {
    const user = setup([...mixed(), source('e', { status: 'approved', title: 'Call recording', source_type: 'audio' })])
    await screen.findByText('Interview: finance lead')
    const rail = screen.getByRole('navigation', { name: 'Collections' })
    expect(within(rail).getAllByRole('button').map((b) => b.textContent)).toEqual(['All sources5', 'Interviews and calls2', 'Support tickets1', 'Surveys1', 'Web research1'])
    await user.click(within(rail).getByRole('button', { name: /Interviews and calls/ }))
    expect(screen.getByText('Call recording')).toBeInTheDocument()
    expect(screen.getByText('Interview: finance lead')).toBeInTheDocument()
    expect(screen.queryByText('Support ticket 4821')).not.toBeInTheDocument()
    expect(within(rail).getByRole('button', { name: /Interviews and calls/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(rail).getByRole('button', { name: /All sources/ }))
    expect(screen.getByText('Support ticket 4821')).toBeInTheDocument()
  })

  it('keeps a collection and a status filter working together', async () => {
    const user = setup(mixed())
    await screen.findByText('Interview: finance lead')
    await user.click(screen.getByRole('tab', { name: /^Approved 2/ }))
    await user.click(within(screen.getByRole('navigation', { name: 'Collections' })).getByRole('button', { name: /Surveys/ }))
    expect(screen.getByText('NPS comments')).toBeInTheDocument()
    expect(screen.queryByText('Support ticket 4821')).not.toBeInTheDocument()
  })

  it('flags a possible duplicate in the list and explains the quality score when a source is opened', async () => {
    const user = setup([source('a', { status: 'approved', title: 'Export call (copy)', duplicate_of: 'z', duplicate_title: 'Export call', similarity: 0.97, quality: 70, quality_notes: ['Near-copy of another source'], chunk_count: 4 })])
    await screen.findAllByText('Possible duplicate of Export call')
    http.GET.mockImplementation(async (path: string) => {
      if (path === '/api/v1/resources/{resource_id}') return { data: { id: 'a', title: 'Export call (copy)', source_type: 'transcript', language: 'en', status: 'approved', content: 'text', summary: null, pii_redacted: false, pii_note: null, segment_id: null, segment: null, analyzed_at: '2026-01-01T00:00:00Z', highlights: [] } }
      return { data: sources }
    })
    await user.click(screen.getAllByRole('button', { name: 'Open Export call (copy)' })[0])
    const quality = await screen.findByRole('region', { name: 'Source quality' })
    expect(within(quality).getByText('Quality 70 / 100')).toBeInTheDocument()
    expect(within(quality).getByText('4 passages indexed')).toBeInTheDocument()
    expect(within(quality).getByText(/97% alike/)).toBeInTheDocument()
    http.POST.mockResolvedValue({ data: { id: 'a', removed_insights: 2 } })
    stream.postStream.mockImplementation(oneRun)
    await user.click(screen.getByRole('button', { name: /Analyse again/ }))
    await user.click(await screen.findByRole('button', { name: 'Remove and analyse again' }))
    await waitFor(() => expect(posts('/api/v1/resources/{resource_id}/reanalyse')).toHaveLength(1))
    await waitFor(() => expect(stream.postStream.mock.calls[0].slice(0, 2)).toEqual(['/api/v1/analyze', { campaign_id: 'c1', resource_ids: ['a'] }]))
  })

  it('does nothing to a source when the confirmation is cancelled', async () => {
    const user = setup([source('a', { status: 'approved', title: 'Export call', analyzed_at: '2026-01-01T00:00:00Z' })])
    http.GET.mockImplementation(async (path: string) => {
      if (path === '/api/v1/resources/{resource_id}') return { data: { id: 'a', title: 'Export call', source_type: 'transcript', language: 'en', status: 'approved', content: 'text', summary: null, pii_redacted: false, pii_note: null, segment_id: null, segment: null, analyzed_at: '2026-01-01T00:00:00Z', highlights: [] } }
      return { data: sources }
    })
    await user.click((await screen.findAllByRole('button', { name: 'Open Export call' }))[0])
    await user.click(await screen.findByRole('button', { name: /Analyse again/ }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(posts('/api/v1/resources/{resource_id}/reanalyse')).toHaveLength(0)
    expect(stream.postStream).not.toHaveBeenCalled()
  })

  it('tells a first-time visitor what can be added', async () => {
    setup([])
    const list = await screen.findByRole('region', { name: 'What you can add' })
    expect(within(list).getByText('Recordings')).toBeInTheDocument()
    expect(within(list).getByText(/up to 24 MB/)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Collections' })).not.toBeInTheDocument() // nothing to group yet
  })

  it('shows a first-time empty state with a way to add sources', async () => {
    setup([])
    expect(await screen.findByRole('heading', { name: 'No sources yet' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add sources' }).length).toBeGreaterThan(0)
  })

  it('says so, and can retry, when the list cannot be loaded', async () => {
    http.GET.mockImplementation(async (path: string) => (path === '/api/v1/campaigns' ? { data: [campaign] } : path === '/api/v1/resources' ? { error: { detail: 'The server is waking up' } } : { data: [] }))
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Vault />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('The server is waking up')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(http.GET.mock.calls.filter(([p]) => p === '/api/v1/resources').length).toBeGreaterThan(1)
  })
})

describe('approving and rejecting', () => {
  it('approves one source from its row', async () => {
    http.POST.mockResolvedValue({ data: { id: 'a', status: 'approved', chunks: 2 } })
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Approve Source a' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Approved and ready to analyse.'))
    expect(http.POST.mock.calls[0][0]).toBe('/api/v1/resources/{resource_id}/approve')
    expect(http.POST.mock.calls[0][1].params.path.resource_id).toBe('a')
  })

  it('rejects one source, and shows the reason when the API refuses', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'No staged resource with that id' } })
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Reject Source a' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No staged resource with that id'))
  })

  it('approves every ticked source that is waiting, one after another, and counts them', async () => {
    http.POST.mockResolvedValue({ data: {} })
    const user = setup([source('a'), source('b'), source('c', { status: 'approved' })])
    await screen.findByText('Source a')
    await user.click(screen.getByLabelText('Select all sources'))
    expect(screen.getByText('3 selected')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Approve 2/ })) // the approved one is not touched
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Approved 2 sources.'))
    expect(posts('/api/v1/resources/{resource_id}/approve').map(([, o]) => o.params.path.resource_id)).toEqual(['a', 'b'])
  })

  it('stops at a rate limit and says how many were not done', async () => {
    http.POST.mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({ error: { detail: 'Too many approvals. Try again in 20 seconds.', status: 429 } })
    const user = setup([source('a'), source('b'), source('c')])
    await screen.findByText('Source a')
    await user.click(screen.getByLabelText('Select all sources'))
    await user.click(screen.getByRole('button', { name: /Approve 3/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error.mock.calls[0][0]).toBe('Too many approvals. Try again in 20 seconds. 2 sources were not done.')
    expect(toast.success).toHaveBeenCalledWith('Approved 1 source.')
    expect(http.POST).toHaveBeenCalledTimes(2) // c was never tried
  })

  it('sets a segment on the ticked sources and tells you when scores were recalculated', async () => {
    http.POST.mockResolvedValue({ data: { updated: 2, segment_id: 's1', rescored: true } })
    const user = setup([source('a'), source('b')])
    await screen.findByText('Source a')
    await user.click(screen.getByLabelText('Select all sources'))
    await user.selectOptions(screen.getByLabelText('Set segment for selected'), 's1')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Segment set on 2 sources. Impact scores were recalculated.'))
    expect(http.POST.mock.calls[0][1].body).toEqual({ resource_ids: ['a', 'b'], segment_id: 's1' })
  })
})

describe('restoring and deleting', () => {
  const deletes = () => http.DELETE.mock.calls.map(([, o]) => o.params.path.resource_id)

  it('puts a rejected source back for review from its row', async () => {
    http.POST.mockResolvedValue({ data: { id: 'a', status: 'staged' } })
    const user = setup([source('a', { status: 'rejected' })])
    await user.click(await screen.findByRole('button', { name: 'Put Source a back for review' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Back in To review.'))
    expect(posts('/api/v1/resources/{resource_id}/restore')).toHaveLength(1)
  })

  it('offers restore and delete only on rejected rows', async () => {
    setup([source('a'), source('b', { status: 'rejected' }), source('c', { status: 'approved', analyzed_at: '2026-10-24T00:00:00Z' })])
    await screen.findByText('Source a')
    expect(screen.getByRole('button', { name: 'Delete Source b' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Source a' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Source c' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Put Source a back/ })).not.toBeInTheDocument()
  })

  it('asks before deleting a rejected source, and deletes nothing when cancelled', async () => {
    const user = setup([source('a', { status: 'rejected' })])
    await user.click(await screen.findByRole('button', { name: 'Delete Source a' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete Source a?' })
    expect(dialog).toHaveTextContent('You can upload the same file again afterwards.')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(http.DELETE).not.toHaveBeenCalled()
  })

  it('deletes after the confirmation', async () => {
    http.DELETE.mockResolvedValue({})
    const user = setup([source('a', { status: 'rejected' })])
    await user.click(await screen.findByRole('button', { name: 'Delete Source a' }))
    await user.click(await screen.findByRole('button', { name: 'Delete source' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Deleted 1 source.'))
    expect(deletes()).toEqual(['a'])
  })

  it('bulk-restores the rejected ones and bulk-deletes only those never analysed', async () => {
    http.POST.mockResolvedValue({ data: {} })
    http.DELETE.mockResolvedValue({})
    const user = setup([source('a'), source('b', { status: 'rejected' }), source('c', { status: 'approved', analyzed_at: '2026-10-24T00:00:00Z' })])
    await screen.findByText('Source a')
    await user.click(screen.getByLabelText('Select all sources'))
    await user.click(screen.getByRole('button', { name: /Put 1 back for review/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 source back in To review.'))
    expect(posts('/api/v1/resources/{resource_id}/restore').map(([, o]) => o.params.path.resource_id)).toEqual(['b'])

    await user.click(screen.getByLabelText('Select all sources'))
    await user.click(screen.getByRole('button', { name: /Delete 2/ })) // the analysed one is left out
    await user.click(await screen.findByRole('button', { name: 'Delete 2 sources' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Deleted 2 sources.'))
    expect(deletes()).toEqual(['a', 'b'])
  })

  it('shows the reason when the server refuses a delete', async () => {
    http.DELETE.mockResolvedValue({ error: { status: 409, detail: 'This source has been analysed' } })
    const user = setup([source('a', { status: 'rejected' })])
    await user.click(await screen.findByRole('button', { name: 'Delete Source a' }))
    await user.click(await screen.findByRole('button', { name: 'Delete source' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('1 source could not be deleted: This source has been analysed'))
  })
})

describe('analysing the ticked sources', () => {
  async function* events() {
    yield { event: 'run', data: { run_id: 'r1' } }
    yield { event: 'summary', data: { selected: 2, analysed: 2, insights: 5, themed: 5, new_themes: 1, roadmap_created: 0, roadmap_updated: 0, failed: 0, errors: [], remaining: 0 } }
  }
  const DONE = '2026-10-24T00:00:00Z'
  const list = () => [
    source('a', { status: 'approved', title: 'Waiting one' }),
    source('b', { status: 'approved', title: 'Waiting two' }),
    source('c', { status: 'approved', title: 'Done one', analyzed_at: DONE }),
    source('d', { status: 'approved', title: 'Done two', analyzed_at: DONE }),
    source('e', { status: 'staged', title: 'Staged one' }),
  ]

  it('offers Analyse for the waiting ones and Analyse again for the done ones, counting each', async () => {
    const user = setup(list())
    await screen.findByText('Waiting one')
    await user.click(screen.getByLabelText('Select all sources'))
    expect(screen.getByRole('button', { name: /Analyse 2$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Analyse 2 again/ })).toBeInTheDocument()
  })

  it('offers neither for sources that are only staged', async () => {
    const user = setup([source('e', { title: 'Staged one' }), source('f', { title: 'Staged two' })])
    await screen.findByText('Staged one')
    await user.click(screen.getByLabelText('Select all sources'))
    expect(screen.queryByRole('button', { name: /Analyse/ })).not.toBeInTheDocument()
  })

  it('reads only the ticked waiting sources, not every source that is waiting', async () => {
    stream.postStream.mockImplementation(events)
    const user = setup(list())
    await user.click(await screen.findByLabelText('Select Waiting one'))
    await user.click(screen.getByRole('button', { name: /Analyse 1$/ }))
    expect(await screen.findByText('2 sources analysed')).toBeInTheDocument()
    expect(stream.postStream.mock.calls[0].slice(0, 2)).toEqual(['/api/v1/analyze', { campaign_id: 'c1', resource_ids: ['a'] }])
  })

  it('confirms, clears each ticked analysed source, then reads exactly those', async () => {
    http.POST.mockResolvedValue({ data: { removed_insights: 1 } })
    stream.postStream.mockImplementation(events)
    const user = setup(list())
    await user.click(await screen.findByLabelText('Select Done one'))
    await user.click(screen.getByLabelText('Select Done two'))
    await user.click(screen.getByRole('button', { name: /Analyse 2 again/ }))
    expect(await screen.findByRole('dialog', { name: 'Analyse 2 sources again?' })).toBeInTheDocument()
    expect(posts('/api/v1/resources/{resource_id}/reanalyse')).toHaveLength(0) // nothing yet
    await user.click(screen.getByRole('button', { name: 'Remove and analyse again' }))
    await waitFor(() => expect(stream.postStream).toHaveBeenCalled())
    expect(posts('/api/v1/resources/{resource_id}/reanalyse').map(([, o]) => o.params.path.resource_id)).toEqual(['c', 'd'])
    expect(stream.postStream.mock.calls[0].slice(0, 2)).toEqual(['/api/v1/analyze', { campaign_id: 'c1', resource_ids: ['c', 'd'] }])
  })

  it('does nothing when the confirmation is cancelled', async () => {
    const user = setup(list())
    await user.click(await screen.findByLabelText('Select Done one'))
    await user.click(screen.getByRole('button', { name: /Analyse 1 again/ }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(posts('/api/v1/resources/{resource_id}/reanalyse')).toHaveLength(0)
    expect(stream.postStream).not.toHaveBeenCalled()
    expect(screen.getByText('1 selected')).toBeInTheDocument() // the selection is kept
  })

  it('is disabled while an analysis is running', async () => {
    stream.postStream.mockImplementation(() => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) }))
    const user = setup(list())
    await user.click(await screen.findByRole('button', { name: 'Run analysis' }))
    await user.click(screen.getByLabelText('Select Done one'))
    expect(screen.getByRole('button', { name: /Analyse 1 again/ })).toBeDisabled()
  })
})

describe('runForEach', () => {
  it('records successes and failures and keeps going after an ordinary failure', async () => {
    const r = await runForEach(['a', 'b', 'c'], async (id) => { if (id === 'b') throw new Error('boom') })
    expect(r.done).toEqual(['a', 'c'])
    expect(r.failed).toEqual([{ id: 'b', message: 'boom' }])
    expect(r.stoppedEarly).toBe(false)
  })
})

describe('analysis', () => {
  const ready = () => [source('a', { status: 'approved' }), source('b', { status: 'approved' })]
  async function* events() {
    yield { event: 'run', data: { run_id: 'r1' } }
    yield { event: 'trace', data: { node: 'extract', status: 'running' } }
    yield { event: 'trace', data: { node: 'extract', status: 'done' } }
    yield { event: 'trace', data: { node: 'cluster', status: 'running' } }
    yield { event: 'summary', data: { selected: 2, analysed: 2, insights: 9, themed: 9, new_themes: 3, roadmap_created: 3, roadmap_updated: 0, failed: 0, errors: [], remaining: 0 } }
  }

  it('offers to analyse what is waiting, shows the steps, then what was found', async () => {
    stream.postStream.mockImplementation(events)
    const user = setup(ready())
    expect(await screen.findByText('2 approved sources are ready to be analysed.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Run analysis' }))
    expect(await screen.findByText('2 sources analysed')).toBeInTheDocument()
    expect(screen.getByText('9 pain points')).toBeInTheDocument()
    expect(screen.getByText('3 new themes')).toBeInTheDocument()
    expect(screen.getByText('Reading sources for pain points')).toBeInTheDocument()
    expect(screen.getByText('Grouping into themes')).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: 'Analysis progress' })
    expect(bar).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText('2 of 2 sources read')).toBeInTheDocument()
    expect(stream.postStream.mock.calls[0].slice(0, 2)).toEqual(['/api/v1/analyze', { campaign_id: 'c1' }])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Found 9 pain points.'))
  })

  it('shows the server message when the run cannot start', async () => {
    stream.postStream.mockImplementation(() => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('An analysis is already running for this campaign')) }) }))
    const user = setup(ready())
    await user.click(await screen.findByRole('button', { name: 'Run analysis' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already running')
    expect(screen.getByRole('button', { name: 'Run analysis' })).toBeEnabled() // can try again
  })

  it('has nothing to run when everything approved is analysed', async () => {
    setup([source('a', { status: 'approved', analyzed_at: '2026-10-24T00:00:00Z' })])
    expect(await screen.findByText('Everything approved has been analysed.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run analysis' })).toBeDisabled()
  })
})

describe('adding sources', () => {
  it('refuses an unsupported file right away, with the reason, and offers nothing to send', async () => {
    setup([source('a')])
    const user = userEvent.setup({ applyAccept: false }) // a dropped file skips the picker's filter
    await user.click(await screen.findByRole('button', { name: 'Add sources' }))
    const input = await screen.findByLabelText('Choose files')
    await user.upload(input, new File(['PK'], 'archive.zip', { type: 'application/zip' }))
    expect(await screen.findByText(/\.zip files are not supported/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add file' })).toBeDisabled()
  })

  it('asks for a spreadsheet\'s text, date and segment columns together, only once a spreadsheet is chosen', async () => {
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Add sources' }))
    expect(screen.queryByRole('group', { name: 'Spreadsheet columns' })).not.toBeInTheDocument()
    await user.upload(await screen.findByLabelText('Choose files'), new File(['Date,Feedback\n2025-01-06,slow'], 'survey.csv', { type: 'text/csv' }))
    const columns = await screen.findByRole('group', { name: 'Spreadsheet columns' })
    expect(within(columns).getAllByRole('textbox').map((box) => box.getAttribute('placeholder'))).toEqual(['Feedback', 'Date', 'Plan'])
  })

  it('uploads a valid file through a presigned URL and then stages it', async () => {
    const put = vi.fn()
    class FakeXhr {
      upload = { onprogress: null as null | ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) }
      onload: null | (() => void) = null
      onerror: null | (() => void) = null
      onabort: null | (() => void) = null
      status = 200
      open(m: string, u: string) { put('open', m, u) }
      send() { queueMicrotask(() => this.onload?.()) }
      abort() {}
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    http.POST.mockImplementation(async (path: string) =>
      path === '/api/v1/uploads'
        ? { data: { key: 'c1/abc/notes.txt', url: 'https://store/put', expires_in: 900, max_bytes: 52428800 } }
        : { data: { duplicates: 0, resources: [{ id: 'n1', title: 'notes.txt', status: 'staged', duplicate: false, chars: 40, language: 'en', redactions: { email: 1 } }] } },
    )
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Add sources' }))
    await user.upload(await screen.findByLabelText('Choose files'), new File(['hello customers, exports are slow'], 'notes.txt', { type: 'text/plain' }))
    await user.selectOptions(screen.getAllByLabelText('Customer segment')[0], 's1') // the Files tab's; the other tabs stay mounted but hidden
    await user.selectOptions(screen.getAllByLabelText('What kind of source is it?')[0], 'ticket')
    await user.click(screen.getByRole('button', { name: 'Add file' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument()) // a form closes when it has been submitted
    expect(toast.success).toHaveBeenCalledWith('Added 1 source for review.')
    expect(put).toHaveBeenCalledWith('open', 'PUT', 'https://store/put')
    expect(posts('/api/v1/uploads')[0][1].body).toMatchObject({ campaign_id: 'c1', filename: 'notes.txt' })
    expect(posts('/api/v1/ingest/stored')[0][1].body).toEqual({ campaign_id: 'c1', key: 'c1/abc/notes.txt', segment_id: 's1', source_type: 'ticket', text_column: null, segment_column: null, date_column: null })
    vi.unstubAllGlobals()
  })

  it('does not stage a file whose upload failed, and says what happened', async () => {
    class FailingXhr {
      upload = { onprogress: null }
      onload: null | (() => void) = null
      onerror: null | (() => void) = null
      onabort: null | (() => void) = null
      status = 0
      open() {}
      send() { queueMicrotask(() => this.onerror?.()) }
      abort() {}
    }
    vi.stubGlobal('XMLHttpRequest', FailingXhr)
    http.POST.mockResolvedValue({ data: { key: 'k', url: 'https://store/put', expires_in: 900, max_bytes: 1 } })
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Add sources' }))
    await user.upload(await screen.findByLabelText('Choose files'), new File(['hello customers'], 'notes.txt', { type: 'text/plain' }))
    await user.click(screen.getByRole('button', { name: 'Add file' }))
    expect(await screen.findByText(/The upload did not finish/)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument() // stays open so the reason can be read and the file retried
    expect(posts('/api/v1/ingest/stored')).toHaveLength(0)
    expect(toast.success).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe('the add sources dialog and accidental closing', () => {
  async function open() {
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Add sources' }))
    await screen.findByRole('dialog')
    return user
  }
  // The page behind a modal dialog cannot be clicked; the click outside lands on the dim overlay.
  const clickOutside = (user: ReturnType<typeof userEvent.setup>) => user.click(document.querySelector('[data-state="open"].inset-0') as HTMLElement)

  it('closes on a click outside, or Escape, while nothing has been filled in', async () => {
    const user = await open()
    await clickOutside(user)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Add sources' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('stays open on a click outside or Escape once anything has been typed, and says why', async () => {
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Paste text' }))
    await user.type(screen.getAllByLabelText('Title')[0], 'Call with Acme')
    expect(screen.getByText(/kept if you click outside/)).toBeInTheDocument()
    await clickOutside(user)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getAllByLabelText('Title')[0]).toHaveValue('Call with Acme') // nothing lost
  })

  it('counts a chosen file, a chosen segment and a typed search as filled in', async () => {
    const user = await open()
    await user.upload(screen.getByLabelText('Choose files'), new File(['hello customers'], 'notes.txt', { type: 'text/plain' }))
    await clickOutside(user)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove notes.txt' }))
    await user.selectOptions(screen.getAllByLabelText('Customer segment')[0], 's1')
    await clickOutside(user)
    expect(screen.getByRole('dialog')).toBeInTheDocument() // a chosen segment is a change too
    await user.selectOptions(screen.getAllByLabelText('Customer segment')[0], '')
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.type(screen.getByLabelText('What should we look for?'), 'invoice software')
    await clickOutside(user)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('still closes with the X, and the form is empty the next time', async () => {
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Paste text' }))
    await user.type(screen.getAllByLabelText('Title')[0], 'Call with Acme')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Add sources' }))
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: 'Paste text' }))
    expect(screen.getAllByLabelText('Title')[0]).toHaveValue('')
    await clickOutside(user) // clean again, so a click outside closes it
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('closes by itself after a pasted note is added, with a message', async () => {
    http.POST.mockImplementation(async (path: string) =>
      path === '/api/v1/uploads'
        ? { data: { key: 'c1/abc/note.txt', url: 'https://store/put', expires_in: 900, max_bytes: 1 } }
        : { data: { duplicates: 0, resources: [{ id: 'n1', title: 'note.txt', status: 'staged', duplicate: false, chars: 90, language: 'en', redactions: {} }] } },
    )
    class OkXhr {
      upload = { onprogress: null }
      onload: null | (() => void) = null
      onerror: null | (() => void) = null
      onabort: null | (() => void) = null
      status = 200
      open() {}
      send() { queueMicrotask(() => this.onload?.()) }
      abort() {}
    }
    vi.stubGlobal('XMLHttpRequest', OkXhr)
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Paste text' }))
    await user.type(screen.getAllByLabelText('Text')[0], 'Our bank connection drops every couple of weeks and nobody notices.')
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(toast.success).toHaveBeenCalledWith('Added 1 source for review.')
    vi.unstubAllGlobals()
  })

  it('closes after a web search that added pages, and stays open when nothing was readable', async () => {
    http.POST.mockResolvedValueOnce({ data: [{ url: 'https://x.test/a', title: 'A thread', resource: { id: 'w1', title: 'A thread', status: 'staged', duplicate: false, chars: 500, language: 'en', redactions: {} } }, { url: 'https://x.test/b', title: 'Paywalled', skipped: 'could not be read' }] })
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.type(screen.getByLabelText('What should we look for?'), 'invoice software complaints')
    await user.click(screen.getByRole('button', { name: 'Search the web' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(toast.success).toHaveBeenCalledWith('Found 2 pages. Added 1 source for review.')

    http.POST.mockResolvedValueOnce({ data: [{ url: 'https://x.test/c', title: 'Paywalled', skipped: 'could not be read' }] })
    await user.click(screen.getByRole('button', { name: 'Add sources' }))
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.type(screen.getByLabelText('What should we look for?'), 'something obscure')
    await user.click(screen.getByRole('button', { name: 'Search the web' }))
    expect(await screen.findByText(/Skipped: could not be read/)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('researching Hacker News and GitHub', () => {
  async function open() {
    const user = setup([source('a')])
    await user.click(await screen.findByRole('button', { name: 'Add sources' }))
    await screen.findByRole('dialog')
    return user
  }
  const staged =(title: string) => ({ id: 'w1', title, status: 'staged', duplicate: false, chars: 500, language: 'en', redactions: {} })

  it('searches Hacker News from the same tab, and says what was added in threads', async () => {
    http.POST.mockResolvedValueOnce({ data: [{ url: 'https://news.ycombinator.com/item?id=1', title: 'Hacker News: Close is painful', resource: staged('Hacker News: Close is painful') }] })
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.click(screen.getByRole('tab', { name: 'Hacker News' }))
    await user.type(screen.getByLabelText('What should we search Hacker News for?'), 'month-end close')
    await user.click(screen.getByRole('button', { name: 'Search Hacker News' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(http.POST).toHaveBeenCalledWith('/api/v1/research/community', { body: { campaign_id: 'c1', kind: 'hackernews', query: 'month-end close', max_results: 5, segment_id: null } })
    expect(toast.success).toHaveBeenCalledWith('Found 1 thread. Added 1 source for review.')
  })

  it('asks for a repository and gets its issues', async () => {
    http.POST.mockResolvedValueOnce({ data: [{ url: 'https://github.com/acme/app/issues/1', title: 'GitHub issue: Exports fail', resource: staged('GitHub issue: Exports fail') }, { url: 'https://github.com/acme/app/issues/2', title: 'GitHub issue: Slow', resource: staged('GitHub issue: Slow') }] })
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.click(screen.getByRole('tab', { name: 'GitHub issues' }))
    expect(screen.getByRole('button', { name: 'Get the issues' })).toBeDisabled() // nothing typed yet
    await user.type(screen.getByLabelText('Which repository?'), 'acme/app')
    await user.click(screen.getByRole('button', { name: 'Get the issues' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Found 2 issues. Added 2 sources for review.'))
    expect(http.POST.mock.calls.at(-1)![0]).toBe('/api/v1/research/community')
    expect(http.POST.mock.calls.at(-1)![1].body).toMatchObject({ kind: 'github', query: 'acme/app' })
  })

  it('still searches the open web by default', async () => {
    http.POST.mockResolvedValueOnce({ data: [{ url: 'https://x.test/a', title: 'A page', resource: staged('A page') }] })
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.type(screen.getByLabelText('What should we look for?'), 'invoice software complaints')
    await user.click(screen.getByRole('button', { name: 'Search the web' }))
    await waitFor(() => expect(http.POST.mock.calls.at(-1)![0]).toBe('/api/v1/research'))
  })

  it('shows the reason when the service refuses, and clears it when the place changes', async () => {
    http.POST.mockResolvedValueOnce({ error: { detail: 'GitHub has no public repository called acme/nope' } })
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.click(screen.getByRole('tab', { name: 'GitHub issues' }))
    await user.type(screen.getByLabelText('Which repository?'), 'acme/nope')
    await user.click(screen.getByRole('button', { name: 'Get the issues' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('no public repository called acme/nope')
    await user.click(screen.getByRole('tab', { name: 'Hacker News' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says so when a repository has no issue with replies', async () => {
    http.POST.mockResolvedValueOnce({ data: [] })
    const user = await open()
    await user.click(screen.getByRole('tab', { name: 'Web research' }))
    await user.click(screen.getByRole('tab', { name: 'GitHub issues' }))
    await user.type(screen.getByLabelText('Which repository?'), 'acme/quiet')
    await user.click(screen.getByRole('button', { name: 'Get the issues' }))
    expect(await screen.findByText(/No issue with replies was found/)).toBeInTheDocument()
  })
})

describe('on a phone', () => {
  it('shows each source as a card with its actions, not a table that scrolls sideways', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    http.POST.mockResolvedValue({ data: {} })
    const user = setup([source('a', { segment: 'Free' }), source('b', { status: 'approved' })])
    expect(await screen.findByText('Source a')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(/Interview · Free/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve Source b' })).not.toBeInTheDocument() // already approved
    await user.click(screen.getByRole('button', { name: 'Approve Source a' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Approved and ready to analyse.'))
    vi.unstubAllGlobals()
  })
})

describe('what each role can do in the Vault', () => {
  afterEach(() => { role.contribute = true; role.manage = true })
  const sourcesFor = () => [source('a', { status: 'staged', title: 'Interview: finance lead' }), source('b', { status: 'approved', title: 'NPS comments', analyzed_at: '2026-10-24T00:00:00Z' })]

  it('shows a viewer the sources and nothing to change them with', async () => {
    role.contribute = false
    role.manage = false
    setup([...sourcesFor(), source('c', { status: 'rejected', title: 'Old survey' })])
    expect(await screen.findByText('Interview: finance lead')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add sources/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Approve Interview/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Reject Interview/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /back for review/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Run analysis/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Open Interview/ })).toBeInTheDocument() // reading is still allowed
  })

  it('lets a researcher add, approve and reject, and analyse, but not read a source again', async () => {
    role.manage = false
    const user = setup(sourcesFor())
    await screen.findByText('Interview: finance lead')
    expect(screen.getByRole('button', { name: /Add sources/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Approve Interview/ })).toBeInTheDocument()
    await user.click(screen.getByLabelText('Select NPS comments'))
    expect(screen.queryByRole('button', { name: /again/ })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toBeInTheDocument()
  })

  it('shows an owner or PM everything, including reading a source again', async () => {
    const user = setup(sourcesFor())
    await screen.findByText('NPS comments')
    await user.click(screen.getByLabelText('Select NPS comments'))
    expect(screen.getByRole('button', { name: /Analyse 1 again/ })).toBeInTheDocument()
  })
})

describe('a bulk action in progress', () => {
  /** POST answers that wait until the test lets each one through, so the page can be looked at mid-way. */
  function held() {
    const waiting: (() => void)[] = []
    http.POST.mockImplementation(() => new Promise((resolve) => waiting.push(() => resolve({ data: {} }))))
    return async () => {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0))
      waiting.shift()!()
    }
  }

  it('shows how far it has got, which source it is on and which wait, and locks the list until it finishes', async () => {
    const next = held()
    const user = setup([source('a'), source('b'), source('c', { status: 'rejected' }), source('d', { status: 'approved', title: 'Waiting one' })])
    await screen.findByText('Source a')
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeEnabled()
    await user.click(screen.getByLabelText('Select Source a'))
    await user.click(screen.getByLabelText('Select Source b'))
    await user.click(screen.getByRole('button', { name: /Approve 2/ }))

    expect(await screen.findByRole('status')).toHaveTextContent('Approving 1 of 2 sources…')
    const bar = screen.getByRole('progressbar', { name: 'Approving sources' })
    expect(bar).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByText(/indexed for search as it is approved/)).toBeInTheDocument()
    const row = (title: string) => within(screen.getByText(title).closest('tr')!)
    expect(row('Source a').getByText('Approving…')).toBeInTheDocument()
    expect(row('Source b').getByText('Queued')).toBeInTheDocument()
    expect(row('Source c').queryByText('Queued')).not.toBeInTheDocument()
    // nothing else can be started meanwhile; reading a source still works
    expect(screen.getByLabelText('Select all sources')).toBeDisabled()
    expect(screen.getByLabelText('Select Source c')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Put Source c back for review' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete Source c' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Reject 2/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Source c' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeDisabled() // an approved source is waiting, but the list is busy

    await next()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Approving 2 of 2 sources…'))
    expect(screen.getByRole('progressbar', { name: 'Approving sources' })).toHaveAttribute('aria-valuenow', '50')
    expect(row('Source b').getByText('Approving…')).toBeInTheDocument()

    await next()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Approved 2 sources.'))
    expect(screen.queryByRole('progressbar', { name: 'Approving sources' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Put Source c back for review' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeEnabled()
  })

  it('shows the same progress while Analyse again clears the sources, before the analysis starts', async () => {
    const next = held()
    stream.postStream.mockImplementation(oneRun)
    const DONE = '2026-10-24T00:00:00Z'
    const user = setup([source('a', { status: 'approved', analyzed_at: DONE }), source('b', { status: 'approved', analyzed_at: DONE })])
    await screen.findByText('Source a')
    await user.click(screen.getByLabelText('Select all sources'))
    await user.click(screen.getByRole('button', { name: /Analyse 2 again/ }))
    await user.click(await screen.findByRole('button', { name: 'Remove and analyse again' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Clearing 1 of 2 sources…')
    expect(screen.getByText(/the analysis starts when this finishes/)).toBeInTheDocument()
    expect(stream.postStream).not.toHaveBeenCalled()
    await next()
    await next()
    await waitFor(() => expect(stream.postStream).toHaveBeenCalled())
    expect(screen.queryByRole('progressbar', { name: 'Clearing sources' })).not.toBeInTheDocument()
  })
})

describe('a run whose connection drops', () => {
  it('says it is checking on the run, then shows what the server found', async () => {
    const { FOLLOW } = await import('@/lib/analysis')
    const pollMs = FOLLOW.pollMs
    FOLLOW.pollMs = 300
    try {
      stream.postStream.mockImplementation(async function* () {
        yield { event: 'run', data: { run_id: 'r1' } }
        yield { event: 'trace', data: { node: 'extract', status: 'running' } }
      }) // and then the connection closes, the way Vercel ends a request at 300 s
      const user = setup([source('a', { status: 'approved', title: 'Waiting one' }), source('b', { status: 'approved', title: 'Waiting two' })])
      const lists = http.GET.getMockImplementation()!
      const ev = (node: string, status: string, output: unknown = null) => ({ node, status, model_used: null, prompt: null, input: null, output, tokens: null, latency_ms: null, created_at: '2026-12-13T00:00:00Z' })
      const found = { selected: 2, analysed: 2, insights: 5, themed: 5, new_themes: 1, roadmap_created: 0, roadmap_updated: 0, failed: 0, errors: [], remaining: 0 }
      http.GET.mockImplementation(async (path: string, init: unknown) =>
        path === '/api/v1/runs/{run_id}'
          ? { data: { run_id: 'r1', status: 'done', tokens: 0, events: [ev('extract', 'running'), ev('extract', 'done'), ev('run', 'done', found)] } }
          : lists(path, init),
      )
      await user.click(await screen.findByRole('button', { name: /Run analysis/ }))
      expect(await screen.findByText(/The connection dropped, but the analysis carries on/)).toBeInTheDocument()
      expect(await screen.findByText('2 sources analysed')).toBeInTheDocument()
      expect(screen.queryByText(/connection closed before the analysis finished/)).not.toBeInTheDocument()
    } finally {
      FOLLOW.pollMs = pollMs
    }
  })
})

describe('a run while you are on another page', () => {
  const found = { selected: 2, analysed: 2, insights: 5, themed: 5, new_themes: 1, roadmap_created: 0, roadmap_updated: 0, failed: 0, errors: [], remaining: 0 }
  const waitingTwo = () => [source('a', { status: 'approved', title: 'Waiting one' }), source('b', { status: 'approved', title: 'Waiting two' })]

  it('keeps going and keeps its progress when you leave the Vault and come back', async () => {
    let finish!: () => void
    const finished = new Promise<void>((resolve) => (finish = resolve))
    stream.postStream.mockImplementation(async function* () {
      yield { event: 'run', data: { run_id: 'r1' } }
      yield { event: 'trace', data: { node: 'extract', status: 'running' } }
      await finished
      yield { event: 'summary', data: found }
    })
    const user = setup(waitingTwo())
    await user.click(await screen.findByRole('button', { name: /Run analysis/ }))
    expect(await screen.findByText('Reading sources for pain points')).toBeInTheDocument()

    cleanup() // another page is opened: the Vault is gone
    setup(waitingTwo()) // and back again
    expect(await screen.findByText('Reading sources for pain points')).toBeInTheDocument()
    expect(screen.getByText(/Working through your approved sources/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop after this batch' })).toBeInTheDocument()
    expect(stream.postStream).toHaveBeenCalledTimes(1) // the same run, not a new one

    finish()
    expect(await screen.findByText('2 sources analysed')).toBeInTheDocument()
  })

  it('picks up a run the server already has going, after a reload or from another tab, and follows it to the end', async () => {
    const { FOLLOW } = await import('@/lib/analysis')
    const pollMs = FOLLOW.pollMs
    FOLLOW.pollMs = 50
    try {
      const ev = (node: string, status: string, input: unknown = null, output: unknown = null) => ({ node, status, model_used: null, prompt: null, input, output, tokens: null, latency_ms: null, created_at: '2026-12-13T00:00:00Z' })
      const soFar = [ev('run', 'running', { resource_ids: null, batch_size: 4 }), ev('extract', 'running')]
      let reads = 0
      setup(waitingTwo(), (path) => {
        if (path === '/api/v1/runs') return { data: [{ run_id: 'r9', status: 'running', workflow_id: null, node_id: null, started_at: '', last_event_at: '', tokens: 0, events: 2 }] }
        if (path !== '/api/v1/runs/{run_id}') return undefined
        return reads++ < 2 // the page reads where it stands, then follows until the server says it is done
          ? { data: { run_id: 'r9', status: 'running', tokens: 0, events: soFar } }
          : { data: { run_id: 'r9', status: 'done', tokens: 0, events: [...soFar, ev('extract', 'done'), ev('run', 'done', null, found)] } }
      })
      expect(await screen.findByText(/Working through your approved sources/)).toBeInTheDocument()
      expect(await screen.findByText('Reading sources for pain points')).toBeInTheDocument()
      expect(screen.getByText('0 of 2 sources read')).toBeInTheDocument()
      expect(await screen.findByText('2 sources analysed')).toBeInTheDocument()
      expect(stream.postStream).not.toHaveBeenCalled() // followed, not started again
    } finally {
      FOLLOW.pollMs = pollMs
    }
  })

  it('leaves a run a Laboratory workflow started to the workflow', async () => {
    setup(waitingTwo(), (path) =>
      path === '/api/v1/runs' ? { data: [{ run_id: 'w1', status: 'running', workflow_id: 'wf', node_id: 'analyse-1', started_at: '', last_event_at: '', tokens: 0, events: 3 }] } : undefined,
    )
    await waitFor(() => expect(http.GET.mock.calls.some(([p]) => p === '/api/v1/runs')).toBe(true))
    expect(await screen.findByRole('button', { name: /Run analysis/ })).toBeEnabled()
    expect(http.GET.mock.calls.some(([p]) => p === '/api/v1/runs/{run_id}')).toBe(false)
  })
})
