import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

const download = vi.hoisted(() => ({ downloadText: vi.fn() }))
vi.mock('@/lib/download', () => download)

import { PainPointExplorer } from './PainPointExplorer'

const row = (n: number, patch = {}) => ({
  id: `i${n}`, summary_text: `Summary ${n}`, quote: `quote number ${n}`, resource_id: `r${n}`, resource_title: `Interview ${n}`,
  start_offset: 0, end_offset: 10, theme_id: 't1', theme: 'Report exports time out', color: '#ec4899', segment_id: 's1', segment: 'Enterprise',
  use_case: null, severity: 4, sentiment: 'negative', kind: 'pain_point', created_at: '2026-10-01T00:00:00Z', ...patch,
})
const page = (items: unknown[], total = items.length) => ({ data: { total, limit: 25, offset: 0, items } })
const themes = [{ id: 't1', label: 'Report exports time out' }, { id: 't2', label: 'Bank matching' }]
const segments = [{ id: 's1', label: 'Enterprise' }, { id: 's2', label: 'Free' }]

const lastQuery = () => http.GET.mock.calls.at(-1)![1].params.query

function setup(url = '/roadmap/pain-points', cards: Record<string, string> = {}) {
  const onOpenSource = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <PainPointExplorer campaignId="c1" campaign="Pilot feedback" themes={themes} segments={segments} cards={cards} onOpenSource={onOpenSource} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { user: userEvent.setup(), onOpenSource }
}

beforeEach(() => http.GET.mockReset().mockResolvedValue(page([row(1), row(2, { segment: null, segment_id: null, severity: 2, kind: 'feature_request', sentiment: 'neutral', theme: null, theme_id: null })])))
afterEach(() => vi.unstubAllGlobals())

describe('the pain-point explorer', () => {
  it('lists each pain point with its quote, theme, segment, severity, type and source', async () => {
    setup()
    const table = await screen.findByRole('table', { name: 'Pain points' })
    const first = within(table).getByText('Summary 1').closest('tr')!
    expect(within(first).getByText('“quote number 1”')).toBeInTheDocument()
    expect(within(first).getByText('Report exports time out')).toBeInTheDocument()
    expect(within(first).getByText('Enterprise')).toBeInTheDocument()
    expect(within(first).getByText(/^4/)).toHaveTextContent('out of 5')
    expect(within(first).getByText(/Pain point ·/)).toBeInTheDocument()
    const second = within(table).getByText('Summary 2').closest('tr')!
    expect(within(second).getByText('No theme')).toBeInTheDocument()
    expect(within(second).getByText('None')).toBeInTheDocument()
    expect(within(second).getByText(/Feature request ·/)).toBeInTheDocument()
    expect(screen.getByText('Showing 1 to 2 of 2')).toBeInTheDocument()
  })

  it('opens the source from a row, at the quote when its position is known', async () => {
    const { user, onOpenSource } = setup()
    await user.click(await screen.findByRole('button', { name: 'Open source Interview 1' }))
    expect(onOpenSource).toHaveBeenCalledWith('r1', { start: 0, end: 10 })
  })

  it('opens the source without a quote position when the row has none', async () => {
    http.GET.mockResolvedValue(page([row(1, { start_offset: null, end_offset: null })]))
    const { user, onOpenSource } = setup()
    await user.click(await screen.findByRole('button', { name: 'Open source Interview 1' }))
    expect(onOpenSource).toHaveBeenCalledWith('r1', undefined)
  })

  it('links a pain point to its theme\'s roadmap card, and only when the theme has one', async () => {
    setup('/roadmap/pain-points', { t1: 'card-9' })
    const table = await screen.findByRole('table', { name: 'Pain points' })
    const link = within(within(table).getByText('Summary 1').closest('tr')!).getByRole('link', { name: 'Open the roadmap card for Report exports time out' })
    expect(link).toHaveAttribute('href', '/roadmap/board?card=card-9')
    expect(within(within(table).getByText('Summary 2').closest('tr')!).queryByRole('link')).not.toBeInTheDocument() // no theme, no card
  })

  it('shows no card link for a theme without a card', async () => {
    setup()
    await screen.findByRole('table', { name: 'Pain points' })
    expect(screen.queryByRole('link', { name: /roadmap card/ })).not.toBeInTheDocument()
  })

  it('asks the server again, from page one, when a filter changes', async () => {
    const { user } = setup()
    await screen.findByRole('table')
    await user.selectOptions(screen.getByLabelText('Theme'), 't2')
    await waitFor(() => expect(lastQuery()).toMatchObject({ theme_id: 't2', offset: 0 }))
    await user.selectOptions(screen.getByLabelText('Customer segment'), 'none')
    await waitFor(() => expect(lastQuery()).toMatchObject({ theme_id: 't2', segment_id: 'none' }))
    await user.selectOptions(screen.getByLabelText('Severity'), '4')
    await waitFor(() => expect(lastQuery()).toMatchObject({ severity_min: 4 }))
    await user.selectOptions(screen.getByLabelText('Kind'), 'feature_request')
    await user.selectOptions(screen.getByLabelText('Sentiment'), 'negative')
    await user.selectOptions(screen.getByLabelText('Sort by'), 'newest')
    await waitFor(() => expect(lastQuery()).toMatchObject({ kind: 'feature_request', sentiment: 'negative', sort: 'newest' }))
  })

  it('searches after a short pause in typing, not on every letter', async () => {
    const { user } = setup()
    await screen.findByRole('table')
    const calls = http.GET.mock.calls.length
    await user.type(screen.getByLabelText('Search pain points'), 'times out')
    expect(http.GET.mock.calls.length).toBe(calls) // nothing yet
    await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'times out' }), { timeout: 2000 })
    expect(http.GET.mock.calls.length).toBe(calls + 1) // one request for the whole phrase
  })

  it('starts from the filters in the address', async () => {
    setup('/roadmap/pain-points?severity=4&q=export&kind=feature_request&page=2')
    expect(await screen.findByLabelText('Severity')).toHaveValue('4')
    expect(screen.getByLabelText('Search pain points')).toHaveValue('export')
    expect(screen.getByLabelText('Kind')).toHaveValue('feature_request')
    expect(lastQuery()).toMatchObject({ severity_min: 4, q: 'export', kind: 'feature_request', offset: 25 })
  })

  it('pages through a long list with Previous, Next and the page numbers', async () => {
    http.GET.mockResolvedValue(page([row(1)], 60))
    const { user } = setup()
    const pager = await screen.findByRole('navigation', { name: 'Pages' })
    expect(within(pager).getByRole('button', { name: 'Page 1 of 3' })).toHaveAttribute('aria-current', 'page')
    expect(within(pager).getByRole('button', { name: 'Previous page' })).toBeDisabled()
    await user.click(within(pager).getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(within(pager).getByRole('button', { name: 'Page 2 of 3' })).toHaveAttribute('aria-current', 'page'))
    expect(lastQuery()).toMatchObject({ offset: 25 })
    await user.click(within(pager).getByRole('button', { name: 'Page 3 of 3' })) // jump straight to a page
    await waitFor(() => expect(lastQuery()).toMatchObject({ offset: 50 }))
    expect(within(pager).getByRole('button', { name: 'Next page' })).toBeDisabled()
  })

  it('shows more per page, or all, and keeps the choice when filters are cleared', async () => {
    http.GET.mockResolvedValue(page([row(1)], 177))
    const { user } = setup('/roadmap/pain-points?severity=4&page=3')
    const size = await screen.findByLabelText('Pain points per page')
    expect(size).toHaveValue('25')
    await user.selectOptions(size, '100')
    await waitFor(() => expect(lastQuery()).toMatchObject({ limit: 100, offset: 0 })) // back to page one
    expect(screen.getByRole('button', { name: 'Page 2 of 2' })).toBeInTheDocument()
    await user.selectOptions(size, 'All')
    await waitFor(() => expect(lastQuery()).toMatchObject({ limit: 500 }))
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument() // one page holds them all
    await user.click(screen.getByRole('button', { name: 'Clear the filter' }))
    await waitFor(() => expect(lastQuery()).toMatchObject({ severity_min: 1, limit: 500 }))
  })

  it('dims the list and says it is updating while new rows are on their way', async () => {
    const { user } = setup()
    await screen.findByRole('table')
    let answer!: (v: unknown) => void
    http.GET.mockReturnValueOnce(new Promise((r) => { answer = r }))
    await user.selectOptions(screen.getByLabelText('Severity'), '4')
    expect(await screen.findByText('Updating…')).toBeInTheDocument()
    expect(screen.getByRole('table').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
    answer(page([row(3)]))
    await waitFor(() => expect(screen.queryByText('Updating…')).not.toBeInTheDocument())
    expect(screen.getByText('Summary 3')).toBeInTheDocument()
  })

  it('says when nothing matches and clears the filters', async () => {
    http.GET.mockResolvedValue(page([], 0))
    const { user } = setup('/roadmap/pain-points?severity=5&kind=pain_point')
    expect(await screen.findByText('No pain points match these filters.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear 2 filters' }))
    await waitFor(() => expect(lastQuery()).toMatchObject({ severity_min: 1, kind: undefined }))
    expect(screen.getByLabelText('Severity')).toHaveValue('1')
  })

  it('says so when there is nothing at all yet', async () => {
    http.GET.mockResolvedValue(page([], 0))
    setup()
    expect(await screen.findByText(/No pain points yet/)).toBeInTheDocument()
  })

  it('shows the error and tries again', async () => {
    http.GET.mockResolvedValueOnce({ error: { detail: 'The server is waking up' } })
    const { user } = setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is waking up')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
  })

  it('downloads every matching pain point as CSV, named after the campaign', async () => {
    const { user } = setup('/roadmap/pain-points?severity=4&page=2')
    await screen.findByRole('table')
    await user.click(screen.getByRole('button', { name: 'Download the 2 matching pain points as CSV' }))
    await waitFor(() => expect(download.downloadText).toHaveBeenCalled())
    const [name, csv, mime] = download.downloadText.mock.calls[0]
    expect(name).toBe('pilot-feedback-pain-points.csv')
    expect(mime).toBe('text/csv')
    expect(csv.split('\r\n')[1]).toMatch(/^Summary 1,quote number 1,Report exports time out,Enterprise,4,/)
    expect(lastQuery()).toMatchObject({ severity_min: 4, offset: 0, limit: 100 }) // all pages, from the first
  })

  it('shows a card for each pain point on a phone', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }))
    setup()
    const list = await screen.findByRole('list', { name: 'Pain points' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
