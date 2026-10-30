import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
  unwrapEmpty: async () => undefined,
}))

const pdf = vi.hoisted(() => ({ saveDashboardPdf: vi.fn() }))
vi.mock('@/lib/studioPdf', () => pdf)
const studio = vi.hoisted(() => ({ changeWorkflow: vi.fn() }))
vi.mock('@/lib/studio', async (original) => ({ ...(await original<typeof import('@/lib/studio')>()), changeWorkflow: studio.changeWorkflow }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { useCampaign } from '@/stores/campaign'
import Roadmap from './Roadmap'

const campaign = { id: 'c1', workspace_id: 'w1', name: 'Month-end research', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 9, themes: 2 }
const theme = (id: string, label: string) => ({
  id, label, description: null, color: '#ec4899', frequency: 5, business_impact: 50, sentiment: 'negative', sentiment_counts: { positive: 0, neutral: 0, negative: 5 }, sentiment_net: -1,
  average_severity: 3, kinds: { pain_point: 5 }, sources: 3, segments: [], use_cases: [],
})
const spec = (patch: Record<string, unknown> = {}) => ({ type: 'bar', x: 'theme', y: 'impact', split_by: null, filters: [], limit: 12, title: null, since: null, until: null, resources: [], ...patch })
const matrix = {
  impact_line: 50, frequency_line: 3,
  points: [
    { theme_id: 't1', label: 'Report exports time out', color: '#ec4899', frequency: 7, business_impact: 100, ice_score: 480, horizon: 'now', quadrant: 'priority', quadrant_label: 'Frequent and high impact' },
    { theme_id: 't2', label: 'Approvals are opaque', color: '#6366f1', frequency: 2, business_impact: 66, ice_score: 280, horizon: 'next', quadrant: 'high_stakes', quadrant_label: 'High impact, mentioned less often' },
  ],
  quadrants: [{ key: 'priority', label: 'Frequent and high impact' }, { key: 'high_stakes', label: 'High impact, mentioned less often' }, { key: 'common_annoyance', label: 'Frequent, lower impact' }, { key: 'monitor', label: 'Lower impact, less frequent' }],
}
const presets = [
  { key: 'top_themes', title: 'Themes by weighted pain points', spec: spec(), result: { x: ['Report exports time out', 'Approvals are opaque'], series: [{ name: 'Weighted pain points', values: [100, 66] }], measure: 'Weighted pain points' } },
  { key: 'sentiment_by_segment', title: 'Sentiment by customer segment', spec: spec({ type: 'stacked_bar', x: 'segment', split_by: 'sentiment' }), result: { x: ['Enterprise', 'Free'], series: [{ name: 'negative', values: [8, 3] }, { name: 'positive', values: [1, 2] }], measure: 'Insights' } },
  { key: 'severity', title: 'How severe are the problems?', spec: spec({ x: 'severity' }), result: { x: ['1', '2', '3'], series: [{ name: 'Insights', values: [0, 0, 0] }], measure: 'Insights' } },
]
const facets = { themes: ['Report exports time out', 'Approvals are opaque'], segments: ['Enterprise', 'Free'], use_cases: ['reporting'], source_types: ['ticket', 'transcript'], languages: ['en'], first_at: '2026-10-05T12:00:00Z', last_at: '2026-10-20T12:00:00Z' }
const made = { spec: spec({ type: 'stacked_bar', x: 'segment', split_by: 'sentiment', title: 'Negative by segment' }), title: 'Negative by segment', model: 'groq:gpt-oss', tokens: 300, result: { x: ['Enterprise', 'Free'], series: [{ name: 'negative', values: [8, 3] }], measure: 'Insights' } }
const result = (label: string) => ({ x: [label], series: [{ name: 'Insights', values: [4] }], measure: 'Insights' })
const ok = { ok: true, status: 200, headers: new Headers() }

type Options = { presetsFail?: boolean; start?: string; role?: string; saved?: { id: string; version: number; doc: unknown } }
type Body = { specs?: Array<Record<string, unknown>>; prompt?: string; doc?: Record<string, unknown>; name?: string; version?: number }

function setup(over: Options = {}) {
  let created: { id: string; version: number; doc: unknown } | null = null // what a first save made, so it is there when the list is read again
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/workspaces') return { data: [{ id: 'w1', name: 'Acme', company: 'Acme', industry: 'SaaS', role: over.role ?? 'owner', campaigns: 1 }] }
    if (path === '/api/v1/campaigns/{campaign_id}/themes') return { data: [theme('t1', 'Report exports time out'), theme('t2', 'Approvals are opaque')] }
    if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: [] }
    if (path === '/api/v1/campaigns/{campaign_id}/opportunity-matrix') return { data: matrix }
    if (path === '/api/v1/campaigns/{campaign_id}/roadmap') return { data: [] }
    if (path === '/api/v1/campaigns/{campaign_id}/charts/facets') return { data: facets }
    if (path === '/api/v1/campaigns/{campaign_id}/charts/presets') return over.presetsFail ? { error: { detail: 'The charts could not be built' } } : { data: presets }
    const there = over.saved ?? created
    if (path === '/api/v1/campaigns/{campaign_id}/canvases') return { data: there ? [{ id: there.id, campaign_id: 'c1', kind: 'dashboard', name: 'Main', version: there.version }] : [] }
    if (path === '/api/v1/canvases/{canvas_id}') return { data: { id: there?.id, campaign_id: 'c1', kind: 'dashboard', name: 'Main', version: there?.version, doc: there?.doc } }
    return { data: {} }
  })
  http.POST.mockImplementation(async (path: string, init: { body: Body }) => {
    if (path.endsWith('/charts/batch')) return { data: { results: init.body.specs!.map((s) => result(`batch ${s.x}`)) } }
    if (path.endsWith('/canvases')) {
      created = { id: 'new1', version: 1, doc: init.body.doc }
      return { data: { id: 'new1', campaign_id: 'c1', kind: 'dashboard', name: 'Main', version: 1, doc: init.body.doc }, response: ok }
    }
    return { data: made }
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[over.start ?? '/roadmap/insights']}>
        <Routes>
          <Route path="/roadmap/:view?" element={<Roadmap />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

type Call = [string, { body: Body; params: { path: { campaign_id: string } } }]
const posts = (suffix: string) => http.POST.mock.calls.filter(([p]) => p.endsWith(suffix)) as Call[]
const tile = (title: string) => within(screen.getByRole('region', { name: title }))
type User = ReturnType<typeof userEvent.setup>
const openMenu = async (user: User, title: string, item: string | RegExp) => {
  await user.click(screen.getByRole('button', { name: `Options for ${title}` }))
  await user.click(await screen.findByRole('menuitem', { name: item }))
}
const asTable = (user: User, title: string) => openMenu(user, title, 'Show as a table')
const chooseFilter = async (user: User, name: RegExp, value: string) => {
  await user.click(screen.getAllByRole('button', { name })[0])
  await user.click(await screen.findByRole('menuitemcheckbox', { name: value }))
  await user.keyboard('{Escape}')
}
const savedDoc = { v: 1, page: { filters: [], since: null, until: null }, tiles: [{ id: 'only', kind: 'chart', title: 'My one chart', prompt: null, spec: spec({ x: 'segment' }), layout: { x: 0, y: 0, w: 6, h: 7 } }] }
const putEcho = async (_p: string, init: { body: { doc: unknown; version: number } }) => ({ data: { id: 'sv', campaign_id: 'c1', kind: 'dashboard', name: 'Main', version: init.body.version + 1, doc: init.body.doc }, response: ok })

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
  http.PUT.mockReset()
  pdf.saveDashboardPdf.mockReset()
  studio.changeWorkflow.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: 'c1' })
})

describe('the sub-pages', () => {
  it('opens the problem space report on the bare section address, with its exports', async () => {
    setup({ start: '/roadmap' })
    expect(await screen.findByText(/themes?, ranked by/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Problem space' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /CSV/ })).toBeInTheDocument()
  })

  it('opens straight on the studio from its address, without the report exports', async () => {
    setup()
    expect(await screen.findByRole('region', { name: 'Opportunity matrix' }, { timeout: 10_000 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Insights Studio' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /CSV/ })).not.toBeInTheDocument() // exports belong to the report
  })
})

describe('the layout of the studio', () => {
  it('has the ask bar first, then the filters, then the charts', async () => {
    setup()
    const ask = await screen.findByRole('region', { name: 'Ask for a chart' })
    const filters = screen.getByRole('group', { name: 'Filters for every chart' })
    const first = await screen.findByRole('region', { name: 'Opportunity matrix' })
    expect(ask.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(filters.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the matrix and each preset as a tile with what it counts, and a legend where there is more than one series', async () => {
    setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    expect(tile('Themes by weighted pain points').getByText('Weighted pain points by theme')).toBeInTheDocument()
    expect(tile('Sentiment by customer segment').getByText('Insights by segment, split by sentiment')).toBeInTheDocument()
    expect(within(tile('Sentiment by customer segment').getByRole('list', { name: 'Legend' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['negative', 'positive'])
    expect(tile('Themes by weighted pain points').queryByRole('list', { name: 'Legend' })).not.toBeInTheDocument() // one series: the title says what it is
    expect(screen.getByRole('region', { name: 'Opportunity matrix' })).toHaveTextContent('All themes') // the matrix does not follow the filters
  })

  it('does not ask the server again for charts that came with their data', async () => {
    setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await new Promise((r) => setTimeout(r, 400))
    expect(posts('/charts/batch')).toHaveLength(0)
  })

  it('says so when a chart has nothing to show, rather than drawing an empty frame', async () => {
    setup()
    await screen.findByRole('region', { name: 'How severe are the problems?' })
    expect(tile('How severe are the problems?').getByText('Nothing to chart for this view.')).toBeInTheDocument()
  })

  it('says so, and can retry, when the charts cannot be built', async () => {
    const user = setup({ presetsFail: true })
    expect(await screen.findByText('The charts could not be built')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Try again' })[0])
    expect(http.GET.mock.calls.filter(([p]) => p.endsWith('/charts/presets')).length).toBeGreaterThan(1)
  })
})

describe('tables and the opportunity matrix', () => {
  it('offers the same numbers as a table, with a total for a stacked chart', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Sentiment by customer segment' })
    await asTable(user, 'Sentiment by customer segment')
    const table = tile('Sentiment by customer segment').getByRole('table', { name: 'Sentiment by customer segment' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Segment', 'negative', 'positive', 'Total'])
    expect(within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([['8', '1', '9'], ['3', '2', '5']])
  })

  it('lists every theme in the matrix, highest impact first, as buttons that filter the others', async () => {
    setup()
    const list = within(await screen.findByRole('list', { name: 'Themes in the matrix' }))
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1Report exports time out7 · 100', '2Approvals are opaque2 · 66'])
    expect(list.getByRole('button', { name: 'Filter the other charts to Report exports time out' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('asking for a chart', () => {
  it('sends the request and puts the chart first, with what was asked, and lets it be removed', async () => {
    const user = setup()
    await user.type(await screen.findByLabelText('Describe the chart you want'), 'negative sentiment by segment as a stacked bar')
    await user.click(screen.getByRole('button', { name: 'Make chart' }))
    expect(await screen.findByRole('region', { name: 'Negative by segment' })).toBeInTheDocument()
    expect(posts('/charts')[0][1].body).toEqual({ prompt: 'negative sentiment by segment as a stacked bar' })
    expect(posts('/charts')[0][1].params.path.campaign_id).toBe('c1')
    expect(screen.getByText(/You asked: “negative sentiment by segment as a stacked bar”/)).toBeInTheDocument()
    expect(screen.getByLabelText('Describe the chart you want')).toHaveValue('') // ready for the next one
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))
    expect(regions.indexOf('Negative by segment')).toBeLessThan(regions.indexOf('Opportunity matrix')) // the newest goes to the top
    expect(posts('/charts/batch')).toHaveLength(0) // it came with its data
    await openMenu(user, 'Negative by segment', 'Remove from dashboard')
    expect(screen.queryByRole('region', { name: 'Negative by segment' })).not.toBeInTheDocument()
  })

  it('shows the newest chart first', async () => {
    const user = setup()
    http.POST.mockReset()
    http.POST.mockResolvedValueOnce({ data: { ...made, title: 'First chart' } }).mockResolvedValueOnce({ data: { ...made, title: 'Second chart' } })
    const box = await screen.findByLabelText('Describe the chart you want')
    await user.type(box, 'one')
    await user.click(screen.getByRole('button', { name: 'Make chart' }))
    await screen.findByRole('region', { name: 'First chart' })
    await user.type(box, 'two')
    await user.click(screen.getByRole('button', { name: 'Make chart' }))
    await screen.findByRole('region', { name: 'Second chart' })
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(titles.indexOf('Second chart')).toBeLessThan(titles.indexOf('First chart'))
  })

  it('puts a suggestion in the box to change, and runs it only when asked', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Sentiment by segment as a stacked bar' }))
    const box = screen.getByLabelText('Describe the chart you want')
    expect(box).toHaveValue('Sentiment by segment as a stacked bar')
    expect(box).toHaveFocus()
    expect(posts('/charts')).toHaveLength(0) // nothing was sent by clicking it
    await user.type(box, ' for Enterprise')
    await user.click(screen.getByRole('button', { name: 'Make chart' }))
    await waitFor(() => expect(posts('/charts')).toHaveLength(1))
    expect(posts('/charts')[0][1].body.prompt).toBe('Sentiment by segment as a stacked bar for Enterprise')
  })

  it('shows the reason when the data cannot answer, and keeps what was typed', async () => {
    const user = setup()
    http.POST.mockReset()
    http.POST.mockResolvedValue({ error: { detail: 'That cannot be answered from this data: there is no pricing information.' } })
    const box = await screen.findByLabelText('Describe the chart you want')
    await user.type(box, 'revenue by plan')
    await user.click(screen.getByRole('button', { name: 'Make chart' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('no pricing information')
    expect(box).toHaveValue('revenue by plan')
  })

  it('will not send a request that is too short', async () => {
    const user = setup()
    await user.type(await screen.findByLabelText('Describe the chart you want'), 'hi')
    expect(screen.getByRole('button', { name: 'Make chart' })).toBeDisabled()
  })
})

describe('filters', () => {
  it('a page filter narrows every chart, in one request, once the person pauses', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await chooseFilter(user, /Filter by sentiment/, 'Negative')
    await waitFor(() => expect(posts('/charts/batch')).toHaveLength(1), { timeout: 3000 })
    const specs = posts('/charts/batch')[0][1].body.specs!
    expect(specs).toHaveLength(3) // the three preset charts; the matrix has no spec
    for (const s of specs) expect(s.filters).toEqual([{ field: 'sentiment', values: ['negative'] }])
    expect(screen.getByRole('button', { name: 'Filter by sentiment, 1 chosen' })).toBeInTheDocument()
  })

  it('several filters and a date range go together, and clearing them brings the standard charts back', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await chooseFilter(user, /Filter by segment/, 'Enterprise')
    await user.type(screen.getByLabelText('Analysed from'), '2026-10-10')
    await waitFor(() => expect(posts('/charts/batch').length).toBeGreaterThan(0), { timeout: 3000 })
    await waitFor(() => expect(posts('/charts/batch').at(-1)![1].body.specs![0]).toMatchObject({ filters: [{ field: 'segment', values: ['enterprise'] }], since: '2026-10-10' }), { timeout: 3000 })
    const before = posts('/charts/batch').length
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 500))
    expect(posts('/charts/batch')).toHaveLength(before) // the unfiltered charts are still cached: nothing to fetch
    expect(screen.getByRole('button', { name: 'Filter by segment' })).toBeInTheDocument()
  })

  it('a chart can have a filter of its own, which only that chart obeys', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Filter this chart')
    const group = within(screen.getByRole('group', { name: 'Filters for Themes by weighted pain points' }))
    await user.click(group.getByRole('button', { name: /Filter by segment/ }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Free' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(posts('/charts/batch')).toHaveLength(1), { timeout: 3000 })
    const specs = posts('/charts/batch')[0][1].body.specs!
    expect(specs).toHaveLength(1) // only this chart asked again
    expect(specs[0]).toMatchObject({ x: 'theme', filters: [{ field: 'segment', values: ['free'] }] })
    expect(tile('Themes by weighted pain points').getByText('1 filter')).toBeInTheDocument()
  })

  it('clicking a value in one chart filters the others but not itself, and clicking again undoes it', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Sentiment by customer segment' })
    await asTable(user, 'Sentiment by customer segment')
    await user.click(tile('Sentiment by customer segment').getByRole('button', { name: 'Filter the other charts to Enterprise' }))
    expect(screen.getByText(/Showing only segment: Enterprise in the other charts/)).toBeInTheDocument()
    await waitFor(() => expect(posts('/charts/batch')).toHaveLength(1), { timeout: 3000 })
    const specs = posts('/charts/batch')[0][1].body.specs!
    expect(specs.map((s) => s.x).sort()).toEqual(['severity', 'theme']) // not the chart that was clicked
    for (const s of specs) expect(s.filters).toEqual([{ field: 'segment', values: ['enterprise'] }])
    const row = tile('Sentiment by customer segment').getByRole('button', { name: 'Filter the other charts to Enterprise' })
    expect(row).toHaveAttribute('aria-pressed', 'true')
    await user.click(row)
    expect(screen.queryByText(/Showing only segment/)).not.toBeInTheDocument()
  })

  it('clicking a theme in the matrix filters the other charts to that theme, and the chip clears it', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Filter the other charts to Approvals are opaque' }))
    expect(screen.getByText(/Showing only theme: Approvals are opaque in the other charts/)).toBeInTheDocument()
    await waitFor(() => expect(posts('/charts/batch')).toHaveLength(1), { timeout: 3000 })
    for (const s of posts('/charts/batch')[0][1].body.specs!) expect(s.filters).toEqual([{ field: 'theme', values: ['approvals are opaque'] }])
    await user.click(screen.getByRole('button', { name: 'Stop filtering the other charts' }))
    expect(screen.queryByText(/Showing only theme/)).not.toBeInTheDocument()
  })

  it('filters that exclude each other show a message and ask for nothing', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await chooseFilter(user, /Filter by theme/, 'Report exports time out')
    await waitFor(() => expect(posts('/charts/batch')).toHaveLength(1), { timeout: 3000 })
    await user.click(screen.getByRole('button', { name: 'Filter the other charts to Approvals are opaque' }))
    // The page says one theme; the matrix click says another: nothing can be both, so the charts say so.
    expect(await tile('Themes by weighted pain points').findByText(/No data matches these filters/, undefined, { timeout: 3000 })).toBeInTheDocument()
    const calls = posts('/charts/batch').length
    await new Promise((r) => setTimeout(r, 500))
    expect(posts('/charts/batch')).toHaveLength(calls) // no request for a combination that cannot match
  })
})

describe('full screen', () => {
  it('opens a chart across the window with its own chart and table views, and closes again', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Sentiment by customer segment' })
    await openMenu(user, 'Sentiment by customer segment', 'Open full screen')
    const dialog = await screen.findByRole('dialog', { name: 'Sentiment by customer segment' })
    await user.click(within(dialog).getByRole('tab', { name: 'Table' }))
    expect(within(dialog).getByRole('table')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close full screen' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('arranging and saving', () => {
  it('a manager\'s first change saves the dashboard as "Main", with the new layout', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Wider')
    await waitFor(() => expect(posts('/canvases')).toHaveLength(1), { timeout: 4000 })
    const saved = posts('/canvases')[0][1].body as { kind: string; name: string; doc: { tiles: { id: string; layout: { w: number } }[] } }
    expect(saved).toMatchObject({ kind: 'dashboard', name: 'Main' })
    expect(saved.doc.tiles.find((t) => t.id === 'preset-top_themes')!.layout.w).toBe(7) // 6, one wider
    expect(await screen.findByText('All changes saved')).toBeInTheDocument()
  })

  it('does not save a dashboard nobody has changed', async () => {
    setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await new Promise((r) => setTimeout(r, 2000))
    expect(posts('/canvases')).toHaveLength(0)
  })

  it('opens a saved dashboard instead of the standard one, and saves changes as a new version', async () => {
    http.PUT.mockImplementation(putEcho)
    const user = setup({ saved: { id: 'sv', version: 4, doc: savedDoc } })
    expect(await screen.findByRole('region', { name: 'My one chart' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Themes by weighted pain points' })).not.toBeInTheDocument()
    await openMenu(user, 'My one chart', 'Taller')
    await waitFor(() => expect(http.PUT).toHaveBeenCalledTimes(1), { timeout: 4000 })
    const body = http.PUT.mock.calls[0][1].body as { version: number; doc: { tiles: { layout: { h: number } }[] } }
    expect(body.version).toBe(4) // built on the version that was opened
    expect(body.doc.tiles[0].layout.h).toBe(8)
    expect(http.PUT.mock.calls[0][1].params.path.canvas_id).toBe('sv')
  })

  it("tells a viewer the team's dashboard is not theirs to change, and saves nothing on its own", async () => {
    const user = setup({ role: 'viewer' })
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    expect(await screen.findByText(/Only an owner or PM changes the team's dashboard/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save as my default' })).not.toBeInTheDocument() // nothing changed yet
    await openMenu(user, 'Themes by weighted pain points', 'Wider')
    await new Promise((r) => setTimeout(r, 2200))
    expect(posts('/canvases')).toHaveLength(0)
    expect(http.PUT).not.toHaveBeenCalled()
  })

  it('offers Share to an owner and only Download PDF to a viewer', async () => {
    setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    expect(screen.getByRole('button', { name: /^Share$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument()
  })

  it('does not offer Share to a viewer', async () => {
    setup({ role: 'viewer' })
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument()
  })

  it('saves the dashboard as it is shown as a PDF named after the campaign', async () => {
    pdf.saveDashboardPdf.mockResolvedValue(undefined)
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }))
    await waitFor(() => expect(pdf.saveDashboardPdf).toHaveBeenCalledTimes(1))
    const [snapshot, filename] = pdf.saveDashboardPdf.mock.calls[0]
    expect(filename).toBe('month-end-research-dashboard.pdf')
    expect(snapshot.campaign).toBe('Month-end research')
    expect(snapshot.tiles.map((t: { title: string | null }) => t.title)).toContain('Themes by weighted pain points')
    const themes = snapshot.tiles.find((t: { title: string | null }) => t.title === 'Themes by weighted pain points')
    expect(themes.result.x).toEqual(['Report exports time out', 'Approvals are opaque']) // it carries the numbers that are on screen
  })

  it('sends a chart to the builder as a Source and a Chart with the spec as it is shown', async () => {
    studio.changeWorkflow.mockResolvedValue({ added: true })
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Open in the builder')
    await waitFor(() => expect(studio.changeWorkflow).toHaveBeenCalledTimes(1))
    const [, campaignId, change] = studio.changeWorkflow.mock.calls[0]
    expect(campaignId).toBe('c1')
    const { doc, added } = change({ v: 1, nodes: [], edges: [] }) // what the builder's workflow would become
    expect(added).toBe(true)
    expect(doc.nodes.map((n: { type: string }) => n.type)).toEqual(['source', 'chart'])
    expect(doc.nodes[1].config.spec).toMatchObject({ type: 'bar', x: 'theme', title: 'Themes by weighted pain points' })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Added to the builder as a Source and a Chart.'))
  })

  it('says so when the workflow has no room for the chart', async () => {
    studio.changeWorkflow.mockResolvedValue({ added: false, reason: 'full' })
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Open in the builder')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('most nodes')))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('says what went wrong when the workflow could not be saved', async () => {
    studio.changeWorkflow.mockRejectedValue(new Error('The workflow was changed by someone else while this was being added. Try again.'))
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Open in the builder')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('changed by someone else')))
  })

  it('does not offer the builder to a viewer, who cannot change the shared workflow', async () => {
    const user = setup({ role: 'viewer' })
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await user.click(screen.getByRole('button', { name: 'Options for Themes by weighted pain points' }))
    await screen.findByRole('menuitem', { name: 'Open full screen' })
    expect(screen.queryByRole('menuitem', { name: 'Open in the builder' })).not.toBeInTheDocument()
  })

  it('lets a viewer save their own arrangement by hand', async () => {
    http.PUT.mockImplementation(async (_p: string, init: { body: { doc: unknown } }) => ({ data: { doc: init.body.doc, updated_at: '2026-10-30T10:00:00Z' }, response: ok }))
    const user = setup({ role: 'viewer' })
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Wider')
    await user.click(await screen.findByRole('button', { name: 'Save as my default' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalledTimes(1))
    expect(http.PUT.mock.calls[0][0]).toBe('/api/v1/campaigns/{campaign_id}/my-dashboard')
    expect(await screen.findByText(/You are using your own arrangement/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save as my default' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Use the team's dashboard" })).toBeInTheDocument()
    expect(posts('/canvases')).toHaveLength(0) // the team's dashboard was never touched
  })

  it('offers keep mine or load theirs when someone else saved first', async () => {
    http.PUT.mockResolvedValueOnce({ error: { detail: 'Someone else saved this since you opened it.', current_version: 9, updated_at: '2026-10-28T10:00:00Z', updated_by: 'u2' }, response: { ok: false, status: 409, headers: new Headers() } })
    http.PUT.mockImplementation(putEcho)
    const user = setup({ saved: { id: 'sv', version: 4, doc: savedDoc } })
    await screen.findByRole('region', { name: 'My one chart' })
    await openMenu(user, 'My one chart', 'Taller')
    const alert = await screen.findByRole('alert', {}, { timeout: 4000 })
    expect(alert).toHaveTextContent('Someone else saved this dashboard')
    await user.click(within(alert).getByRole('button', { name: 'Keep mine' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect((http.PUT.mock.calls[1][1].body as { version: number }).version).toBe(9) // on top of theirs
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('goes back to the standard dashboard on request', async () => {
    const user = setup()
    await screen.findByRole('region', { name: 'Themes by weighted pain points' })
    await openMenu(user, 'Themes by weighted pain points', 'Remove from dashboard')
    expect(screen.queryByRole('region', { name: 'Themes by weighted pain points' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Back to the standard dashboard/ }))
    expect(await screen.findByRole('region', { name: 'Themes by weighted pain points' })).toBeInTheDocument()
  })
})
