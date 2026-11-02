import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

const studio = vi.hoisted(() => ({ changeDashboard: vi.fn() }))
vi.mock('@/lib/studio', () => studio)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import type { NodeState } from '@/lib/workflow/execute'
import type { Doc } from '@/lib/workflow/registry'
import { STARTER } from '@/lib/workflow/starter'
import { validate } from '@/lib/workflow/compile'
import { WorkflowList } from './WorkflowList'

const source = (id: string, title: string, over = {}) => ({ id, title, source_type: 'interview', language: 'en', status: 'approved', segment_id: null, segment: null, ...over })

let workspaceRole = 'owner'
http.GET.mockImplementation(async (path: string) => {
  if (path === '/api/v1/resources') return { data: [source('r1', 'Interview with Dana'), source('r2', 'Survey export', { source_type: 'survey', language: 'ms' }), source('r3', 'Draft notes', { status: 'staged' })] }
  if (path === '/api/v1/campaigns/{campaign_id}/segments') return { data: [{ id: 's1', name: 'Enterprise', weight: 3 }] }
  if (path === '/api/v1/campaigns/{campaign_id}/themes') return { data: [{ id: 't1', label: 'Exports' }] }
  if (path === '/api/v1/workspaces') return { data: [{ id: 'w1', name: 'W', role: workspaceRole }] }
  return { data: [] }
})

/** The list with a real, editable workflow behind it (the saving is covered with the hook). */
function Harness({ canManage = true, start = STARTER, states = {} }: { canManage?: boolean; start?: Doc; states?: Record<string, NodeState> }) {
  const [doc, setDoc] = useState<Doc>(start)
  const flow = {
    doc,
    edit: (change: (d: Doc) => Doc) => canManage && setDoc((d) => change(d)),
    resetToStarter: () => setDoc(STARTER),
    startAgain: async () => setDoc(STARTER),
    adopt: vi.fn(),
    canvasId: null,
    canvasName: 'Main',
    issues: validate(doc),
    canManage,
    save: { status: canManage ? ('saved' as const) : ('readonly' as const), problem: null, conflict: null, keepMine: vi.fn(), loadTheirs: vi.fn(), retry: vi.fn(), flush: vi.fn().mockResolvedValue(undefined) },
  }
  const run = { states, status: 'idle', announcement: '', previewing: false, running: false, run: vi.fn(), stop: vi.fn() }
  return <WorkflowList flow={flow as never} run={run as never} campaignId="c1" onSwitch={vi.fn()} />
}

const show = (props = {}) => {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Harness {...props} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('the workflow on a small screen', () => {
  it('lists the nodes in the order they run, each saying what it is set to', () => {
    show()
    const steps = within(screen.getByRole('list', { name: 'Workflow steps' })).getAllByRole('listitem')
    expect(steps.map((s) => within(s).getByRole('heading').textContent)).toEqual(['1. Source', '2. Analyse', '3. Themes', '4. Roadmap', '5. Chart', '6. Forecast'])
    expect(within(steps[0]).getByText('All approved sources')).toBeInTheDocument()
    expect(within(steps[1]).getByText(/Takes its input from Source/)).toBeInTheDocument()
  })

  it('adds a node from the menu and opens its settings', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: /Add a node/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Filter' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filter' })
    expect(within(sheet).getByText(/Keeps what matches every rule/)).toBeInTheDocument()
    expect(within(sheet).getByRole('combobox', { name: /Input from/ })).toHaveValue('') // not wired yet
    expect(within(sheet).getByText(/Filter needs an input/)).toBeInTheDocument()
  })

  it('wires a node with its "Input from" menu, and the problem goes away', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: /Add a node/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Filter' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filter' })
    await user.selectOptions(within(sheet).getByRole('combobox', { name: /Input from/ }), within(sheet).getByRole('option', { name: /^Source:/ }))
    expect(within(sheet).queryByText(/Filter needs an input/)).not.toBeInTheDocument()
  })

  it('only offers inputs that would work (no loops, no result nodes)', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Analyse' }))
    const sheet = await screen.findByRole('dialog', { name: 'Analyse' })
    const options = within(within(sheet).getByRole('combobox', { name: /Input from/ })).getAllByRole('option').map((o) => o.textContent)
    expect(options.some((o) => o?.startsWith('Source:'))).toBe(true)
    expect(options.some((o) => o?.startsWith('Chart:') || o?.startsWith('Forecast:') || o?.startsWith('Themes:'))).toBe(false)
  })

  it('changes a node\'s settings and shows them on its card', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Themes' }))
    const sheet = await screen.findByRole('dialog', { name: 'Themes' })
    const how = within(sheet).getByLabelText('How many themes')
    await user.clear(how)
    await user.type(how, '3')
    await user.click(within(sheet).getByRole('button', { name: 'Close settings' }))
    expect(screen.getByText('Top 3 by impact score')).toBeInTheDocument()
  })

  it('offers the real sources, approved ones only, when picking by hand', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Source' }))
    const sheet = await screen.findByRole('dialog', { name: 'Source' })
    await user.selectOptions(within(sheet).getByRole('combobox', { name: 'Start from' }), 'pick')
    expect(await within(sheet).findByRole('checkbox', { name: /Interview with Dana/ })).toBeInTheDocument()
    expect(within(sheet).getByRole('checkbox', { name: /Survey export/ })).toBeInTheDocument()
    expect(within(sheet).queryByRole('checkbox', { name: /Draft notes/ })).not.toBeInTheDocument() // staged: it cannot be analysed yet
    expect(within(sheet).getByText(/Pick at least one source/)).toBeInTheDocument()
    await user.click(within(sheet).getByRole('checkbox', { name: /Survey export/ }))
    expect(within(sheet).queryByText(/Pick at least one source/)).not.toBeInTheDocument()
  })

  it('sets up a Forecast node from a question in words, including a length the menu did not have', async () => {
    http.POST.mockResolvedValue({ data: { metric: 'impact', theme_id: 't1', segment_id: 's1', horizon_weeks: 6, summary: 'Business impact per week about Exports, from Enterprise, 6 weeks ahead', model: 'x', tokens: 5 } })
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Forecast' }))
    const sheet = await screen.findByRole('dialog', { name: 'Forecast' })
    await user.type(within(sheet).getByRole('textbox', { name: /Or ask in words/ }), 'enterprise impact of exports for six weeks{Enter}')
    expect(await within(sheet).findByText(/Understood as: Business impact per week about Exports/)).toBeInTheDocument()
    expect(within(sheet).getByRole('combobox', { name: 'Look ahead' })).toHaveValue('6')
    expect(within(sheet).getByRole('combobox', { name: 'Measure' })).toHaveValue('impact')
    await user.click(within(sheet).getByRole('button', { name: 'Close settings' }))
    expect(screen.getByText(/6 weeks ahead/)).toBeInTheDocument() // the node shows what it is now set to
  })

  it('shows each source with its type, and explains the words in a help dialog', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'How the builder works' }))
    const help = await screen.findByRole('dialog', { name: 'How the builder works' })
    expect(within(help).getByText(/A recurring problem/)).toBeInTheDocument()
    expect(within(help).getByText(/Pain points from different sources that say the same thing/)).toBeInTheDocument()
    await user.click(within(help).getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Edit Source' }))
    const sheet = await screen.findByRole('dialog', { name: 'Source' })
    await user.selectOptions(within(sheet).getByRole('combobox', { name: 'Start from' }), 'pick')
    expect(await within(sheet).findByRole('checkbox', { name: 'Survey export (Survey)' })).toBeInTheDocument()
  })

  it('offers one grouping choice instead of raw numbers, and shows old exact numbers as custom', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Analyse' }))
    const sheet = await screen.findByRole('dialog', { name: 'Analyse' })
    expect(within(sheet).queryByLabelText(/Join an existing theme/)).not.toBeInTheDocument()
    const grouping = within(sheet).getByRole('combobox', { name: 'Theme grouping' })
    expect(grouping).toHaveValue('balanced')
    await user.selectOptions(grouping, 'stricter')
    expect(within(sheet).getByText(/Only very close complaints are merged/)).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'Close settings' }))
    expect(screen.getByText('Stricter theme grouping')).toBeInTheDocument()
  })

  it('offers a chart for the Insights Studio only once it has been drawn, with the sources it was built on', async () => {
    studio.changeDashboard.mockResolvedValue({ added: true })
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Chart' }))
    const before = await screen.findByRole('dialog', { name: 'Chart' })
    expect(within(before).getByRole('button', { name: /Add to Insights Studio/ })).toBeDisabled()
    expect(within(before).getByText(/Run the workflow first/)).toBeInTheDocument()
  })

  it('adds a drawn chart to the dashboard, and says so', async () => {
    studio.changeDashboard.mockReset()
    studio.changeDashboard.mockImplementation(async (_client: unknown, _campaign: string, change: (d: { tiles: unknown[] }) => { tiles: { kind: string; spec?: { resources: string[] } }[] }) => {
      const next = change({ tiles: [] })
      expect(next.tiles[0]).toMatchObject({ kind: 'chart', spec: { resources: ['r2'] } }) // exactly what was drawn, scoped as it was
      return { added: true }
    })
    const drawn = { status: 'done', log: [], result: { kind: 'chart', spec: { type: 'bar', x: 'theme', y: 'insights', split_by: null, filters: [], limit: 8, title: 'Mine', since: null, until: null, resources: ['r2'] }, result: { x: ['A'], series: [{ name: 's', values: [1] }], measure: 'm' } } } as NodeState
    const user = show({ states: { 'chart-1': drawn } })
    await user.click(screen.getByRole('button', { name: 'Edit Chart' }))
    const sheet = await screen.findByRole('dialog', { name: 'Chart' })
    await user.click(within(sheet).getByRole('button', { name: /Add to Insights Studio/ }))
    expect(studio.changeDashboard).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith('Chart added to the Insights Studio.', expect.objectContaining({ action: expect.objectContaining({ label: 'Open it' }) }))
  })

  it('waits for a forecast to run before it can be added, since the sources it follows are not known until then', async () => {
    // before it has run, the sources it follows are not known yet
    const first = show()
    await first.click(screen.getByRole('button', { name: 'Edit Forecast' }))
    const waiting = await screen.findByRole('dialog', { name: 'Forecast' })
    expect(within(waiting).getByRole('button', { name: /Add to Insights Studio/ })).toBeDisabled()
    await first.click(within(waiting).getByRole('button', { name: 'Close settings' }))
  })

  it('adds a run forecast to the dashboard', async () => {
    studio.changeDashboard.mockReset()
    studio.changeDashboard.mockImplementation(async (_c: unknown, _id: string, change: (d: { tiles: unknown[] }) => { tiles: { kind: string; title: string; forecast: { horizon_weeks: number; resource_ids: string[] } }[] }) => {
      const next = change({ tiles: [] })
      expect(next.tiles[0]).toMatchObject({ kind: 'forecast', forecast: { horizon_weeks: 4, resource_ids: ['r2'] } })
      expect(next.tiles[0].title).toBe('New pain points per week, 4 weeks ahead')
      return { added: false, reason: 'full' }
    })
    const ran = { status: 'done', log: [], result: { kind: 'forecast', forecast: { metric: 'insights', series: [], forecast: null }, scope: ['r2'] } } as unknown as NodeState
    const user = show({ states: { 'forecast-1': ran } })
    await user.click(screen.getByRole('button', { name: 'Edit Forecast' }))
    const sheet = await screen.findByRole('dialog', { name: 'Forecast' })
    const add = within(sheet).getByRole('button', { name: /Add to Insights Studio/ })
    expect(add).toBeEnabled()
    await user.click(add)
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/most tiles it can hold/))
  })

  it('does not offer it to someone who cannot change the shared dashboard', async () => {
    workspaceRole = 'viewer'
    const user = show({ canManage: false })
    await user.click(screen.getByRole('button', { name: 'View Chart' }))
    const sheet = await screen.findByRole('dialog', { name: 'Chart' })
    expect(within(sheet).queryByRole('button', { name: /Add to Insights Studio/ })).not.toBeInTheDocument()
    workspaceRole = 'owner'
  })

  it('removes a node and what was joined to it', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Forecast' }))
    const sheet = await screen.findByRole('dialog', { name: 'Forecast' })
    await user.click(within(sheet).getByRole('button', { name: /Remove this node/ }))
    expect(screen.queryByRole('button', { name: 'Edit Forecast' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
  })

  it('lets someone who cannot save look but not change', async () => {
    const user = show({ canManage: false })
    expect(screen.queryByRole('button', { name: /Add a node/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'View Themes' }))
    const sheet = await screen.findByRole('dialog', { name: 'Themes' })
    expect(within(sheet).getByLabelText('How many themes')).toBeDisabled()
    expect(within(sheet).getByText(/Only an owner or PM can change/)).toBeInTheDocument()
    expect(screen.getByText(/Look only/)).toBeInTheDocument()
  })

  it('says what a stacked bar without a split needs, in the chart settings', async () => {
    const user = show()
    await user.click(screen.getByRole('button', { name: 'Edit Chart' }))
    const sheet = await screen.findByRole('dialog', { name: 'Chart' })
    await user.selectOptions(within(sheet).getByRole('combobox', { name: 'Split by' }), '')
    expect(within(sheet).getByText('A stacked bar needs a split.')).toBeInTheDocument()
  })
})
