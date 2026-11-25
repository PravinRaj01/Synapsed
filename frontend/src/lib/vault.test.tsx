import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useBulkSources } from './vault'

function setup() {
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useBulkSources(), { wrapper })
  const keys = () => invalidate.mock.calls.map(([filters]) => (filters?.queryKey as string[])[0])
  return { run: result.current, keys }
}

describe('bulk actions on sources', () => {
  it('refresh the source list after each source and everything else once at the end', async () => {
    const { run, keys } = setup()
    const done = await run(['a', 'b', 'c'], async () => {})
    expect(done.done).toEqual(['a', 'b', 'c'])
    const seen = keys()
    expect(seen.filter((k) => k === 'sources')).toHaveLength(3 + 1) // one per source, then the final refresh
    for (const key of ['segments', 'themes', 'overview', 'campaigns', 'notifications']) expect(seen.filter((k) => k === key)).toHaveLength(1)
  })

  it('still refresh everything at the end when one fails', async () => {
    const { run, keys } = setup()
    const result = await run(['a', 'b'], async (id) => { if (id === 'b') throw new Error('boom') })
    expect(result.failed).toEqual([{ id: 'b', message: 'boom' }])
    expect(keys().filter((k) => k === 'overview')).toHaveLength(1)
  })
})
