import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { ImportDialog } from './ImportDialog'

const file = (name: string, content: unknown) => new File([JSON.stringify(content)], name)
const flowFile = { format: 'synapsed.workflow', format_version: 1, name: 'Smell report', doc: { v: 1, nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], edges: [] }, refs: {} }
const boardFile = { format: 'synapsed.dashboard', format_version: 1, name: 'Board', doc: { v: 1, page: {}, tiles: [{ id: 't' }] }, refs: {} }
const result = (dropped: string[]) => ({ canvas: { id: 'new', campaign_id: 'c1', kind: 'workflow', name: 'Smell report', version: 1, updated_by: null, updated_at: '', created_at: '', doc: {} }, matched: 2, total: 3, dropped })

beforeEach(() => http.POST.mockReset())

function show(kind: 'workflow' | 'dashboard' = 'workflow') {
  const props = { onOpenChange: vi.fn(), onImported: vi.fn() }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ImportDialog open kind={kind} campaignId="c1" {...props} />
    </QueryClientProvider>,
  )
  return { ...props, user: userEvent.setup({ applyAccept: false }) }
}
const chooser = () => screen.getByLabelText(/file/i, { selector: 'input[type="file"]' })

describe('importing a file', () => {
  it('starts at step 1 and asks for a file of the right kind', () => {
    show()
    expect(screen.getByText('Step 1 of 3: Choose the file')).toBeInTheDocument()
    expect(chooser()).toHaveAttribute('accept', '.synfl')
  })

  it('goes to step 2 with what the file holds, then imports it under the chosen name', async () => {
    http.POST.mockResolvedValue({ data: result([]) })
    const { user } = show()
    await user.upload(chooser(), file('smell.synfl', flowFile))
    expect(await screen.findByText('Step 2 of 3: Check it and name it')).toBeInTheDocument()
    expect(screen.getByText(/holds a workflow with 3 nodes/)).toBeInTheDocument()
    const name = screen.getByRole('textbox')
    expect(name).toHaveValue('Smell report')
    await user.clear(name)
    await user.type(name, 'Imported smell report')
    await user.click(screen.getByRole('button', { name: 'Import as a new workflow' }))
    expect(await screen.findByText('Step 3 of 3: Done')).toBeInTheDocument()
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/canvases/import', {
      params: { path: { campaign_id: 'c1' } },
      body: { file: flowFile, name: 'Imported smell report', file_name: 'smell.synfl' },
    })
  })

  it('says how much matched, lists what was left out, and opens the new tab on request', async () => {
    http.POST.mockResolvedValue({ data: result(['Source node: 1 source not found in this campaign', 'Filter node: 1 segment not found in this campaign']) })
    const { user, onImported, onOpenChange } = show()
    await user.upload(chooser(), file('smell.synfl', flowFile))
    await user.click(await screen.findByRole('button', { name: 'Import as a new workflow' }))
    expect(await screen.findByText(/2 of 3 themes, segments and sources were found/)).toBeInTheDocument()
    const left = screen.getByRole('region', { name: 'What was left out' })
    expect(left).toHaveTextContent('Source node: 1 source not found in this campaign')
    expect(left).toHaveTextContent('Filter node: 1 segment not found in this campaign')
    await user.click(screen.getByRole('button', { name: 'Open Smell report' }))
    expect(onImported).toHaveBeenCalledWith('new')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('shows no "left out" box when everything matched', async () => {
    http.POST.mockResolvedValue({ data: result([]) })
    const { user } = show()
    await user.upload(chooser(), file('smell.synfl', flowFile))
    await user.click(await screen.findByRole('button', { name: 'Import as a new workflow' }))
    await screen.findByText('Step 3 of 3: Done')
    expect(screen.queryByRole('region', { name: 'What was left out' })).not.toBeInTheDocument()
  })

  it('points a dashboard file to the Insights Studio when it is chosen in the builder', async () => {
    const { user } = show('workflow')
    await user.upload(chooser(), new File([JSON.stringify(boardFile)], 'board.synfl')) // the right ending, the wrong contents
    expect(await screen.findByRole('alert')).toHaveTextContent(/ends differently|holds a dashboard/)
    await user.upload(chooser(), file('board.synds', boardFile))
    expect(await screen.findByRole('alert')).toHaveTextContent('Import it from the Insights Studio instead')
    expect(screen.getByText('Step 1 of 3: Choose the file')).toBeInTheDocument()
  })

  it('stays on step 2 and shows the reason when the server refuses', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'A campaign can keep at most 20 workflows. Delete one first.' } })
    const { user } = show()
    await user.upload(chooser(), file('smell.synfl', flowFile))
    await user.click(await screen.findByRole('button', { name: 'Import as a new workflow' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('at most 20 workflows')
    await waitFor(() => expect(screen.getByText('Step 2 of 3: Check it and name it')).toBeInTheDocument())
  })

  it('lets a different file be chosen from step 2', async () => {
    const { user } = show()
    await user.upload(chooser(), file('smell.synfl', flowFile))
    await user.click(await screen.findByRole('button', { name: 'Choose another file' }))
    expect(screen.getByText('Step 1 of 3: Choose the file')).toBeInTheDocument()
  })
})
