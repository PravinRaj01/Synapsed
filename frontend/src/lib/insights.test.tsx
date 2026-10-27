import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('./api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { fetchChartBatch, useFacets } from './insights'

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>

beforeEach(() => {
  http.GET.mockReset()
  http.POST.mockReset()
})

describe('fetchChartBatch', () => {
  it('sends every spec in one request and returns the results in the same order', async () => {
    const results = [{ x: ['a'], series: [], measure: 'm' }, { x: ['b'], series: [], measure: 'm' }]
    http.POST.mockResolvedValue({ data: { results } })
    const specs = [{ type: 'bar', x: 'theme', y: 'insights' }, { type: 'pie', x: 'kind', y: 'impact', since: '2026-10-01' }] as never
    expect(await fetchChartBatch('c1', specs)).toEqual(results)
    expect(http.POST).toHaveBeenCalledTimes(1)
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/charts/batch', { params: { path: { campaign_id: 'c1' } }, body: { specs } })
  })

  it('says what went wrong when the server refuses the batch', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'too many charts' } })
    await expect(fetchChartBatch('c1', [])).rejects.toThrow('too many charts')
  })
})

describe('useFacets', () => {
  it('asks for the filter options of the campaign', async () => {
    const facets = { themes: ['Slow export'], segments: ['Free'], use_cases: [], source_types: ['ticket'], languages: ['en'], first_at: null, last_at: null }
    http.GET.mockResolvedValue({ data: facets })
    const { result } = renderHook(() => useFacets('c1'), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(facets))
    expect(http.GET).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/charts/facets', { params: { path: { campaign_id: 'c1' } } })
  })

  it('waits until there is a campaign', () => {
    renderHook(() => useFacets(null), { wrapper })
    expect(http.GET).not.toHaveBeenCalled()
  })
})
