import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentType } from 'react'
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
// React Flow measures the screen, which jsdom cannot; draw each node with its own component instead (the real canvas is checked in the browser).
vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ nodes, nodeTypes }: { nodes: { id: string; type: string; data: unknown }[]; nodeTypes: Record<string, ComponentType<{ id: string; data: unknown }>> }) => (
    <div data-testid="flow">{nodes.map((n) => { const Node = nodeTypes[n.type]; return <Node key={n.id} id={n.id} data={n.data} /> })}</div>
  ),
  Background: () => null, Controls: () => null, Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' }, MarkerType: { ArrowClosed: 'arrowclosed' }, BackgroundVariant: { Dots: 'dots' },
}))

import { useCampaign } from '@/stores/campaign'
import Laboratory from './Laboratory'

const campaign = { id: 'c1', workspace_id: 'w1', name: 'Launch', goal: null, created_at: '2026-10-01T00:00:00Z', resources: 3, staged: 0, insights: 9, themes: 2 }
const node = (id: string, label: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, label, kind, description: `${label} does its work.`, virtual: false, parent: null, ...extra })
const pipeline = {
  nodes: [node('select', 'Select', 'store'), node('extract', 'Extract', 'llm'), node('cluster', 'Cluster', 'code'), node('decide', 'Decide (agent)', 'agent', { virtual: true, parent: 'cluster' }), node('score', 'Score', 'code')],
  edges: [{ source: 'select', target: 'extract', conditional: false, virtual: false }, { source: 'extract', target: 'cluster', conditional: false, virtual: false }, { source: 'cluster', target: 'decide', conditional: true, virtual: true }, { source: 'decide', target: 'cluster', conditional: false, virtual: true }, { source: 'cluster', target: 'score', conditional: false, virtual: false }],
  mermaid: 'flowchart LR\n  select --> extract\n', trace_nodes: ['select', 'extract', 'cluster', 'decide', 'score'],
}
const run = (id: string, status = 'done', tokens = 500) => ({ run_id: id, started_at: '2026-10-25T14:05:00Z', last_event_at: '2026-10-25T14:06:00Z', tokens, events: 6, status })
const event = (node: string, status: string, extra: Record<string, unknown> = {}) => ({ node, status, model_used: null, prompt: null, input: null, output: null, tokens: null, latency_ms: null, created_at: '2026-10-25T14:05:00Z', ...extra })
const finished = {
  run_id: 'r1', status: 'done', tokens: 500,
  events: [
    event('run', 'running'), event('select', 'running'), event('select', 'done'),
    event('extract', 'running'), event('extract', 'done', { model_used: 'groq:gpt-oss', tokens: 500, latency_ms: 1200, prompt: 'You find pain points in customer research.', input: { resource: 'Interview' }, output: { insights: 'x'.repeat(900) } }),
    event('cluster', 'running'), event('cluster', 'done'), event('run', 'done'),
  ],
}

let state: { runs: ReturnType<typeof run>[]; detail: Record<string, typeof finished>; waiting: number; fail?: string }

function setup(over: Partial<typeof state> = {}, url = '/laboratory/pipeline') {
  state = { runs: [run('r1')], detail: { r1: finished }, waiting: 0, ...over }
  http.GET.mockImplementation(async (path: string, opts?: { params?: { path?: { run_id?: string } } }) => {
    if (path === '/api/v1/campaigns') return { data: [campaign] }
    if (path === '/api/v1/pipeline') return state.fail ? { error: { detail: state.fail } } : { data: pipeline }
    if (path === '/api/v1/runs') return { data: state.runs }
    if (path === '/api/v1/runs/{run_id}') return { data: state.detail[opts!.params!.path!.run_id!] }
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

const where = () => within(screen.getByRole('group', { name: 'Replay' })).getByRole('status')
const step = (name: string) => screen.getByRole('button', { name: `Open ${name}` }).closest('div')!

beforeEach(() => {
  for (const m of Object.values(http)) m.mockReset()
  analysis.runAnalysis.mockReset()
  dl.downloadText.mockReset()
  Object.values(toast).forEach((f) => f.mockReset())
  useCampaign.setState({ campaignId: 'c1' })
})
afterEach(() => vi.useRealTimers())

describe('the pipeline tab', () => {
  it('shows every step of the real graph with what the latest run did', async () => {
    setup()
    await screen.findByTestId('flow')
    for (const label of ['Select', 'Extract', 'Cluster', 'Decide (agent)', 'Score']) expect(screen.getByRole('button', { name: `Open ${label}` })).toBeInTheDocument()
    const extract = step('Extract')
    expect(within(extract).getByText('Done')).toBeInTheDocument()
    expect(within(extract).getByText(/500 tokens/)).toBeInTheDocument()
    expect(within(extract).getByText('groq:gpt-oss')).toBeInTheDocument()
    expect(within(extract).getByText('Model')).toBeInTheDocument() // the kind is written, not only coloured
    expect(within(step('Score')).getByText('Not run')).toBeInTheDocument()
  })

  it('can show the same steps as a list', async () => {
    const user = setup()
    await screen.findByTestId('flow')
    await user.click(screen.getByRole('tab', { name: 'Steps' }))
    const list = screen.getByRole('list', { name: 'Pipeline steps' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
    expect(within(list).getByText('Inside clustering')).toBeInTheDocument()
    expect(screen.queryByTestId('flow')).not.toBeInTheDocument()
  })

  it('replays a run step by step, from nothing to the finished picture', async () => {
    const user = setup()
    const position = await screen.findByLabelText('Replay position')
    expect(where()).toHaveTextContent('Step 6 of 6: Cluster finished') // the run marker is not a frame
    fireEvent.change(position, { target: { value: '0' } })
    expect(within(step('Select')).getByText('Not run')).toBeInTheDocument()
    expect(where()).toHaveTextContent('Step 0 of 6: Nothing has happened yet')
    await user.click(screen.getByRole('button', { name: 'Next step' }))
    expect(within(step('Select')).getByText('Working')).toBeInTheDocument()
    expect(where()).toHaveTextContent('Select is working')
    fireEvent.change(position, { target: { value: '3' } })
    expect(within(step('Select')).getByText('Done')).toBeInTheDocument()
    expect(within(step('Extract')).getByText('Working')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Previous step' }))
    expect(where()).toHaveTextContent('Step 2 of 6: Select finished')
  })

  it('plays a run forward on its own and stops at the end', async () => {
    setup()
    await screen.findByLabelText('Replay position')
    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText('Replay position'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(750) })
    expect(where()).toHaveTextContent('Step 5 of 6')
    act(() => { vi.advanceTimersByTime(2000) })
    expect(where()).toHaveTextContent('Step 6 of 6')
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('opens a step to show its model, cost, prompt, input and a long output cut short', async () => {
    const user = setup()
    await screen.findByTestId('flow')
    await user.click(screen.getByRole('button', { name: 'Open Extract' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Extract does its work.')).toBeInTheDocument()
    const section = within(dialog).getByLabelText('In this run')
    expect(within(section).getByText(/2 events · 500 tokens/)).toBeInTheDocument()
    expect(within(section).getByText('Prompt')).toBeInTheDocument()
    expect(within(section).getByText('You find pain points in customer research.')).toBeInTheDocument()
    expect(within(section).getByText(/"resource": "Interview"/)).toBeInTheDocument()
    expect(within(section).queryByText(/x{800}/)).not.toBeInTheDocument()
    await user.click(within(section).getByRole('button', { name: 'Show all' }))
    expect(within(section).getByText(/x{800}/)).toBeInTheDocument()
  })

  it('says so when a step did not run in the chosen run', async () => {
    const user = setup()
    await screen.findByTestId('flow')
    await user.click(screen.getByRole('button', { name: 'Open Score' }))
    expect(await screen.findByText(/did not run in the selected run/)).toBeInTheDocument()
  })

  it('switches to another run', async () => {
    const other = { run_id: 'r2', status: 'error', tokens: 10, events: [event('run', 'running'), event('select', 'error'), event('run', 'error')] }
    const user = setup({ runs: [run('r1'), run('r2', 'error', 10)], detail: { r1: finished, r2: other } })
    await screen.findByTestId('flow')
    await user.selectOptions(screen.getByLabelText('Run'), 'r2')
    await waitFor(() => expect(within(step('Select')).getByText('Failed')).toBeInTheDocument())
    expect(within(step('Extract')).getByText('Not run')).toBeInTheDocument()
  })

  it('downloads the diagram as Mermaid', async () => {
    const user = setup()
    await screen.findByTestId('flow')
    await user.click(screen.getByRole('button', { name: /Diagram/ }))
    expect(dl.downloadText).toHaveBeenCalledWith('synapsed-pipeline.mmd', pipeline.mermaid, 'text/vnd.mermaid')
  })

  it('explains why it cannot run when no source is waiting, and offers it when one is', async () => {
    setup({ waiting: 0 })
    await screen.findByTestId('flow')
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeDisabled()
    expect(screen.getByText(/No approved sources are waiting/)).toBeInTheDocument()
  })

  it('runs the analysis and lights the steps up as it works', async () => {
    let finish: (v: unknown) => void = () => {}
    let onTrace: (e: unknown) => void = () => {}
    analysis.runAnalysis.mockImplementation((_id: string, handlers: { onTrace: (e: unknown) => void }) => {
      onTrace = handlers.onTrace
      return new Promise((resolve) => { finish = resolve })
    })
    const user = setup({ waiting: 2 })
    await screen.findByTestId('flow')
    await user.click(screen.getByRole('button', { name: /Run analysis/ }))
    expect(analysis.runAnalysis.mock.calls[0][0]).toBe('c1')
    expect(await screen.findByText(/Running now/)).toBeInTheDocument()
    expect(within(step('Extract')).getByText('Not run')).toBeInTheDocument() // a live run starts from nothing
    act(() => onTrace({ node: 'extract', status: 'running' }))
    expect(within(step('Extract')).getByText('Working')).toBeInTheDocument()
    act(() => onTrace({ node: 'extract', status: 'done', model_used: 'gemini:flash', tokens: 120, latency_ms: 800 }))
    expect(within(step('Extract')).getByText('Done')).toBeInTheDocument()
    expect(within(step('Extract')).getByText('gemini:flash')).toBeInTheDocument()
    expect(screen.queryByLabelText('Replay position')).not.toBeInTheDocument() // no replay while live
    await act(async () => finish({ summary: { analysed: 2 } }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Analysed 2 sources.'))
    expect(screen.queryByText(/Running now/)).not.toBeInTheDocument()
  })

  it('reports a refused run in plain words', async () => {
    analysis.runAnalysis.mockRejectedValue(new Error('An analysis is already running for this campaign'))
    const user = setup({ waiting: 1 })
    await screen.findByTestId('flow')
    await user.click(screen.getByRole('button', { name: /Run analysis/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('An analysis is already running for this campaign'))
  })

  it('follows a run that is still going', async () => {
    setup({ runs: [run('r1', 'running')], detail: { r1: { ...finished, status: 'running', events: [event('run', 'running'), event('select', 'done'), event('extract', 'running')] } } })
    await screen.findByLabelText('Replay position')
    expect(within(step('Extract')).getByText('Working')).toBeInTheDocument()
    expect(screen.getByText(/A run is in progress/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Run analysis/ })).toBeDisabled()
  })

  it('has an empty state when nothing has been run', async () => {
    setup({ runs: [], detail: {} })
    await screen.findByTestId('flow')
    expect(screen.getByText(/No analysis has been run for this campaign yet/)).toBeInTheDocument()
    expect(within(step('Extract')).getByText('Not run')).toBeInTheDocument()
    expect(screen.getByLabelText('Run')).toBeDisabled()
  })

  it('offers a retry when the pipeline cannot be loaded', async () => {
    setup({ fail: 'The server is waking up' })
    expect(await screen.findByText('The server is waking up')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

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
    expect(await screen.findByRole('heading', { name: 'Forecast' })).toBeInTheDocument()
    expect(screen.getAllByText('Estimate').length).toBeGreaterThanOrEqual(2)
    expect(await screen.findByText('Rising by about 1.5 pain points a week')).toBeInTheDocument()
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

  it('opens the pipeline from its address', async () => {
    setup()
    await screen.findByTestId('flow')
    expect(screen.getByRole('heading', { level: 1, name: 'Pipeline' })).toBeInTheDocument()
  })

  it('opens the scenario page from its address', async () => {
    setup({}, '/laboratory/scenario')
    expect(await screen.findByRole('heading', { level: 1, name: 'Scenario' })).toBeInTheDocument()
    expect(screen.queryByTestId('flow')).not.toBeInTheDocument()
  })
})
