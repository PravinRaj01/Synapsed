import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { auditSteps, clip, groupSteps } from '@/lib/runAudit'
import { RunDetails } from './RunDetails'
import recorded from '../../../../../backend/data/demo/recorded_run.json'

const long = `${'A line of the prompt.\n'.repeat(60)}end`
const event = (node: string, status: string, over = {}) => ({
  node, status, model_used: null, prompt: null, input: null, output: null, tokens: null, latency_ms: null, created_at: '2026-01-01T00:00:00Z', ...over,
})
const runs = [
  { run_id: 'r2', node_id: 'n1', workflow_id: 'w1', started_at: '2026-02-01T10:00:00Z', status: 'done', tokens: 900, events: 5, last_event_at: '' },
  { run_id: 'r1', node_id: 'n1', workflow_id: 'w1', started_at: '2026-01-01T10:00:00Z', status: 'done', tokens: 100, events: 5, last_event_at: '' },
  { run_id: 'x', node_id: 'other', workflow_id: 'w1', started_at: '2026-03-01T10:00:00Z', status: 'done', tokens: 1, events: 1, last_event_at: '' },
]
const detail = (id: string) => ({
  run_id: id, status: 'done', tokens: id === 'r2' ? 900 : 100,
  events: [
    event('run', 'running'),
    event('extract', 'running'),
    event('extract', 'done', { model_used: id === 'r2' ? 'gemini-2.5-flash' : 'llama-3.3', tokens: 800, latency_ms: 4200, prompt: long, input: { text: 'hello' }, output: { pain_points: [] } }),
    event('score', 'done'),
  ],
})

function setup(list = runs) {
  http.GET.mockImplementation(async (path: string, opts: { params: { path?: { run_id: string } } }) => {
    if (path === '/api/v1/runs') return { data: list }
    if (path === '/api/v1/runs/{run_id}') return { data: detail(opts.params.path!.run_id) }
    return { data: [] }
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><RunDetails campaignId="c1" workflowId="w1" nodeId="n1" /></QueryClientProvider>)
  return userEvent.setup()
}

describe('run details', () => {
  it('lists the finished steps with their model, tokens and time, leaving out running markers', async () => {
    setup()
    const section = await screen.findByRole('region', { name: 'Run details' })
    expect(await within(section).findByText('Reading sources for pain points')).toBeInTheDocument()
    expect(within(section).getByText('gemini-2.5-flash · 800 tokens · 4.2 s')).toBeInTheDocument()
    expect(within(section).getByText('Scoring impact')).toBeInTheDocument()
    expect(within(section).getByText('No model was used in this step.')).toBeInTheDocument()
    expect(within(section).getAllByRole('listitem')).toHaveLength(2)
    expect(within(section).getByText('900 tokens in all')).toBeInTheDocument()
  })

  it('cuts a long prompt short and shows all of it on request', async () => {
    const user = setup()
    const section = await screen.findByRole('region', { name: 'Run details' })
    await user.click(await within(section).findByText('Reading sources for pain points'))
    const before = within(section).getByText(/A line of the prompt/).textContent!.length
    await user.click(within(section).getByRole('button', { name: 'Show all' }))
    expect(within(section).getByText(/end$/).textContent!.length).toBeGreaterThan(before)
    expect(within(section).getByRole('button', { name: 'Show less' })).toBeInTheDocument()
  })

  it('switches to an earlier run, and only offers runs of this node', async () => {
    const user = setup()
    const picker = await screen.findByRole('combobox', { name: 'Earlier run' })
    expect(within(picker).getAllByRole('option')).toHaveLength(2)
    await user.selectOptions(picker, 'r1')
    expect(await screen.findByText('llama-3.3 · 800 tokens · 4.2 s')).toBeInTheDocument()
  })

  it('shows nothing before the node has run', async () => {
    setup([])
    await vi.waitFor(() => expect(http.GET).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Run details' })).not.toBeInTheDocument()
  })
})

describe('run audit helpers', () => {
  it('keeps short text whole and cuts long text at a line end', () => {
    expect(clip('short')).toEqual({ text: 'short', cut: false })
    const c = clip(long)
    expect(c.cut).toBe(true)
    expect(c.text.endsWith('prompt.')).toBe(true)
  })

  it('turns events into steps, skipping bookkeeping', () => {
    const steps = auditSteps(detail('r1').events as never)
    expect(steps.map((s) => s.node)).toEqual(['extract', 'score'])
    expect(steps[0].input).toContain('"text": "hello"')
    expect(steps[1].model).toBeNull()
  })

  it('groups repeated steps, and puts a stage without a start marker inside the stage still running', () => {
    const shape = (events: unknown[]) => groupSteps(events as never).map((g) => [g.node, g.steps.length, g.inner.map((i) => [i.node, i.steps.length])])
    expect(shape(recorded.events)).toEqual([
      ['select', 1, []], ['extract', 5, []], ['embed', 1, []], ['cluster', 1, [['decide', 5]]],
      ['name_themes', 1, []], ['score', 1, []], ['roadmap', 2, []],
    ])
    // A stage that comes after the open one has finished is its own row, not inside it.
    expect(shape(detail('r1').events)).toEqual([['extract', 1, []], ['score', 1, []]])
  })

  it('marks a group failed when one of its steps failed', async () => {
    http.GET.mockImplementation(async (path: string) => {
      if (path === '/api/v1/runs') return { data: [runs[0]] }
      return { data: { run_id: 'r2', status: 'error', tokens: 1, events: [
        event('extract', 'running'), event('extract', 'done', { model_used: 'm', tokens: 5 }), event('extract', 'error', { model_used: 'm', tokens: 3 }),
      ] } }
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><RunDetails campaignId="c1" workflowId="w1" nodeId="n1" /></QueryClientProvider>)
    const section = await screen.findByRole('region', { name: 'Run details' })
    const row = (await within(section).findByText('Reading sources for pain points')).closest('li')!
    expect(within(row).getByText('(2)')).toBeInTheDocument()
    expect(within(row).getByText('2 model calls · 8 tokens')).toBeInTheDocument()
    expect(within(row).getByText('1 of 2')).toBeInTheDocument()
    expect(row.querySelector('summary')!.textContent).toContain('Failed')
  })

  it("shows the demo's recorded run in 7 rows: repeats grouped, each close call inside grouping with its tool call", async () => {
    const events = recorded.events.map((e) => ({ ...e, created_at: '2026-01-01T00:00:00Z' }))
    http.GET.mockImplementation(async (path: string) => {
      if (path === '/api/v1/runs') return { data: [runs[0]] }
      return { data: { run_id: 'r2', status: 'done', tokens: 1, events } }
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><RunDetails campaignId="c1" workflowId="w1" nodeId="n1" /></QueryClientProvider>)
    const section = await screen.findByRole('region', { name: 'Run details' })
    for (const label of ['Choosing sources', 'Reading sources for pain points', 'Grouping into themes', 'Scoring impact', 'Drafting the roadmap']) {
      expect((await within(section).findAllByText(label)).length).toBeGreaterThan(0)
    }
    expect(section.querySelector(':scope > ol')!.children).toHaveLength(7)
    const grouping = within(section).getByText('Grouping into themes').closest('li')!
    const closeCalls = within(grouping).getByText('Settling close calls').closest('li')!
    const decides = recorded.events.filter((e) => e.node === 'decide').length
    expect(within(closeCalls).getByText(`(${decides})`)).toBeInTheDocument()
    expect(within(closeCalls).getAllByText(new RegExp(`^\\d of ${decides}$`))).toHaveLength(decides)
    expect(within(section).getAllByText(/"tool": "append_pain_point"/).length).toBeGreaterThan(0)
  })
})
