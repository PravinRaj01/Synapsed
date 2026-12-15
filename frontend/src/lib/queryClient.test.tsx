import { QueryClientProvider, useMutation } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './errors'
import { makeQueryClient } from './queryClient'

const refused = () => Promise.reject(new ApiError(409, 'Notion could not be reached.'))

function setup<T>(hook: () => T) {
  const client = makeQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(hook, { wrapper }).result
}

/** Let the mutation settle and the app-wide toast take its turn. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))

let shown: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  shown = vi.spyOn(toast, 'error')
})
afterEach(() => {
  shown.mockRestore()
  toast.dismiss()
})

describe('a failed change shows one toast', () => {
  it('when the screen shows its own toast for it (the Notion card, #337)', async () => {
    const m = setup(() => useMutation({ mutationFn: refused }))
    act(() => m.current.mutate(undefined, { onError: (e) => toast.error(e.message) }))
    await settle()
    expect(shown).toHaveBeenCalledTimes(1)
  })

  it('when the screen shows nothing: the app-wide toast does', async () => {
    const m = setup(() => useMutation({ mutationFn: refused }))
    act(() => m.current.mutate())
    await settle()
    expect(shown.mock.calls).toEqual([['Notion could not be reached.']])
  })

  it('when the hook has its own onError, such as a rollback', async () => {
    const rolledBack = vi.fn()
    const m = setup(() => useMutation({ mutationFn: refused, onError: rolledBack }))
    act(() => m.current.mutate())
    await settle()
    expect(rolledBack).toHaveBeenCalledTimes(1)
    expect(shown).toHaveBeenCalledTimes(1)
  })

  it('when a screen catches mutateAsync and adds what happened to the message', async () => {
    const m = setup(() => useMutation({ mutationFn: refused }))
    await act(async () => {
      try {
        await m.current.mutateAsync()
      } catch (e) {
        toast.error(`"Exports" stayed in Now. ${(e as Error).message}`)
      }
    })
    await settle()
    expect(shown.mock.calls).toEqual([['"Exports" stayed in Now. Notion could not be reached.']])
  })

  it('and two different failures still show two', async () => {
    const m = setup(() => useMutation({ mutationFn: (n: number) => Promise.reject(new Error(`Failure ${n}`)) }))
    act(() => m.current.mutate(1))
    await settle()
    act(() => m.current.mutate(2))
    await settle()
    expect(shown.mock.calls).toEqual([['Failure 1'], ['Failure 2']])
  })
})
