import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))
const analysis = vi.hoisted(() => ({ runAnalysis: vi.fn() }))
vi.mock('@/lib/analysis', () => analysis)
const dl = vi.hoisted(() => ({ downloadText: vi.fn() }))
vi.mock('@/lib/download', () => dl)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/components/lab/builder/WorkflowBuilder', () => ({ default: ({ campaignId }: { campaignId: string }) => <div>Workflow builder for {campaignId}</div> })) // its own tests cover it

import { useCampaign } from '@/stores/campaign'
import Laboratory from './Laboratory'

const campaign = { id: 'c1', workspace_id: 'w1', name: 'Launch', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 9, themes: 2 }

type State = { waiting: number }
let state: State

function setup(over: Partial<State> = {}, url = '/laboratory/scenario') {
  state = { waiting: 0, ...over }
  http.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/campaigns/{campaign_id}/overview') return { data: { resources: { total: 3, staged: 0, waiting_for_analysis: state.waiting } } }
    if (path === '/api/v1/campaigns/{campaign_id}/themes') return { data: [{ id: 't1', label: 'Exports' }, { id: 't2', label: 'Approvals' }] }
    if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: [{ id: 's1', name: 'Enterprise', weight: 3, tier: 'enterprise', resources: 1, insights: 1 }, { id: 's2', name: 'Free', weight: 1, tier: 'free', resources: 1, insights: 1 }] }
    return { data: [] }
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/laboratory/:view?" element={<Laboratory />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  for (const m of Object.values(http)) m.mockReset()
  analysis.runAnalysis.mockReset()
  dl.downloadText.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: 'c1' })
})
afterEach(() => vi.useRealTimers())

const forecast = (over: Record<string, unknown> = {}) => ({
  metric: 'insights', scope: {}, estimate: true, trend: 'rising', weekly_change: 1.5, method: 'Holt linear trend', weeks_used: 4, interval: '80%',
  note: 'An estimate from past weekly counts only.', narrative: 'Pain points are rising.',
  series: [{ week: '2026-10-05', value: 3, partial: false }, { week: '2026-10-12', value: 5, partial: false }, { week: '2026-10-19', value: 6, partial: true }],
  forecast: [{ week: '2026-10-26', value: 7, lower: 5, upper: 9 }], ...over,
})

describe('the scenario tab', () => {
  function scenarioSetup(f: unknown = forecast()) {
    const user = setup({}, '/laboratory/scenario')
    http.POST.mockImplementation(async (path: string) => (path.endsWith('/forecast') ? (f instanceof Error ? { error: { detail: f.message } } : { data: f }) : { data: {} }))
    return user
  }

  it('opens from the address and says it is an estimate', async () => {
    scenarioSetup()
    expect(await screen.findByRole('heading', { name: 'Forecast' }, { timeout: 10_000 })).toBeInTheDocument()
    expect(screen.getAllByText('Estimate').length).toBeGreaterThanOrEqual(2)
    expect(await screen.findByText('Rising by about 1.5 pain points a week', {}, { timeout: 10_000 })).toBeInTheDocument()
    expect(screen.getByText('Pain points are rising.')).toBeInTheDocument()
    expect(screen.getByText(/using 4 complete weeks/)).toBeInTheDocument()
  })

  it('shows the numbers as a table, with the current week marked', async () => {
    const user = scenarioSetup()
    await screen.findByText('Rising by about 1.5 pain points a week')
    await user.click(screen.getByRole('tab', { name: 'Table' }))
    const table = screen.getByRole('table', { name: /by week/ })
    expect(within(table).getByText(/\(so far\)/)).toBeInTheDocument()
    expect(within(table).getByText('5 to 9')).toBeInTheDocument()
  })

  it('shows the history and the reason when there are too few weeks to forecast', async () => {
    scenarioSetup(forecast({ forecast: null, trend: null, weekly_change: null, narrative: null, note: 'A forecast needs at least 4 complete weeks of data; there are 1 so far.' }))
    expect(await screen.findByText(/needs at least 4 complete weeks/)).toBeInTheDocument()
    expect(screen.queryByText(/Rising|Falling|Flat/)).not.toBeInTheDocument()
  })

  it('asks again for the chosen theme, segment, measure and horizon', async () => {
    const user = scenarioSetup()
    await screen.findByText('Rising by about 1.5 pain points a week')
    await user.selectOptions(screen.getByLabelText('Theme'), 't2')
    await user.selectOptions(screen.getByLabelText('Customer segment'), 's1')
    await user.selectOptions(screen.getByLabelText('Measure'), 'impact')
    await user.selectOptions(screen.getByLabelText('Look ahead'), '8')
    await waitFor(() => {
      const last = http.POST.mock.calls.filter((c) => c[0].endsWith('/forecast')).at(-1)!
      expect(last[1].body).toMatchObject({ metric: 'impact', theme_id: 't2', segment_id: 's1', horizon_weeks: 8 })
    })
  })

  it('offers a retry when the forecast fails', async () => {
    scenarioSetup(new Error('Too many requests. Try again in a minute.'))
    expect(await screen.findByText('Too many requests. Try again in a minute.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  const result = {
    estimate: true, assumptions: { segment_weights: [{ segment: 'Free', from: 1, to: 5 }], extra_insights: [{ theme: 'Approvals', segment: null, count: 4 }] },
    themes: [
      { theme_id: 't1', label: 'Exports', before: { business_impact: 100, rank: 1, frequency: 5 }, after: { business_impact: 70, rank: 2, frequency: 5 }, impact_change: -30, rank_change: -1 },
      { theme_id: 't2', label: 'Approvals', before: { business_impact: 66, rank: 2, frequency: 2 }, after: { business_impact: 100, rank: 1, frequency: 6 }, impact_change: 34, rank_change: 1 },
    ],
    top_before: 'Exports', top_after: 'Approvals', narrative: 'Approvals would lead.', note: 'A what-if on the stored data. It is not a prediction.',
  }

  it('asks for a change before running a what-if', async () => {
    const user = scenarioSetup()
    await screen.findByLabelText('Enterprise weight')
    await user.click(screen.getByRole('button', { name: 'Run what-if' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Change a segment weight or add some pain points first.')
    expect(http.POST.mock.calls.some((c) => c[0].endsWith('/scenario'))).toBe(false)
  })

  it('runs a what-if on changed weights and added pain points, and shows how the ranking moves', async () => {
    const user = scenarioSetup()
    http.POST.mockImplementation(async (path: string) => (path.endsWith('/scenario') ? { data: result } : { data: forecast() }))
    const free = await screen.findByLabelText('Free weight')
    await user.clear(free)
    await user.type(free, '5')
    await user.click(screen.getByRole('button', { name: /Add pain points/ }))
    await user.selectOptions(screen.getByLabelText('Theme', { selector: 'select[aria-label="Theme"]' }), 't2')
    await user.click(screen.getByRole('button', { name: 'Run what-if' }))
    const call = await waitFor(() => { const c = http.POST.mock.calls.find((x) => x[0].endsWith('/scenario')); expect(c).toBeTruthy(); return c! })
    expect(call[1].body).toEqual({ segment_weights: { s2: 5 }, extra_insights: [{ theme_id: 't2', segment_id: null, count: 5, severity: null }], narrative: true })

    const out = await screen.findByLabelText('What-if result')
    expect(within(out).getByText(/Top theme moves from/)).toBeInTheDocument()
    expect(within(out).getByText('Free counts 1 → 5')).toBeInTheDocument()
    expect(within(out).getByText('4 more pain points about Approvals')).toBeInTheDocument()
    expect(within(out).getByText('Approvals would lead.')).toBeInTheDocument()
    await user.click(within(out).getByRole('tab', { name: 'Table' }))
    const row = within(out).getByRole('row', { name: /Approvals/ })
    expect(within(row).getByText('up 1 place')).toBeInTheDocument() // the move is written, not only an arrow
    expect(within(row).getByText('+34')).toBeInTheDocument()
    expect(within(within(out).getByRole('row', { name: /Exports/ })).getByText('down 1 place')).toBeInTheDocument()
  })

  it('shows the server\'s reason when a what-if is refused, and resets', async () => {
    const user = scenarioSetup()
    http.POST.mockImplementation(async (path: string) => (path.endsWith('/scenario') ? { error: { detail: 'Some of those themes are not part of this campaign' } } : { data: forecast() }))
    const weight = await screen.findByLabelText('Enterprise weight')
    await user.clear(weight)
    await user.type(weight, '9')
    await user.click(screen.getByRole('button', { name: 'Run what-if' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Some of those themes are not part of this campaign')
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByLabelText('Enterprise weight')).toHaveValue(3)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('the laboratory sub-pages', () => {
  it('opens the workflow builder on the bare section address, with the whole page for the canvas', async () => {
    setup({}, '/laboratory')
    expect(await screen.findByText('Workflow builder for c1')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument() // the canvas has its own toolbar
  })

  it('opens the scenario page from its address', async () => {
    setup({}, '/laboratory/scenario')
    expect(await screen.findByRole('heading', { level: 1, name: 'Scenario' })).toBeInTheDocument()
      })
})
