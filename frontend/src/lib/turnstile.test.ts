import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_HEADER, useChallenge } from './turnstile'

type Options = { callback: (token: string) => void; 'error-callback': () => boolean; sitekey: string; execution: string }

function fakeTurnstile(tokens: string[] = ['t1', 't2']) {
  let options: Options
  const api = {
    render: vi.fn((_el: HTMLElement, o: Options) => ((options = o), 'w1')),
    reset: vi.fn(),
    remove: vi.fn(),
    execute: vi.fn(() => options.callback(tokens.shift() ?? 'more')),
    fail: () => options['error-callback'](),
  }
  window.turnstile = api as unknown as Window['turnstile']
  return api
}

// The hook needs its container mounted before challenge() runs, as it is on the sign-in page.
function mount() {
  const view = renderHook(() => useChallenge())
  view.result.current.box.current = document.createElement('div')
  return view
}

beforeEach(() => vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '0xKEY'))
afterEach(() => {
  vi.unstubAllEnvs()
  delete window.turnstile
})

describe('useChallenge', () => {
  it('does nothing when no site key is configured (local development and previews)', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '')
    const api = fakeTurnstile()
    const { result } = mount()
    expect(await result.current.challenge()).toEqual([])
    expect(api.render).not.toHaveBeenCalled()
  })

  it('returns the token as a header for the auth client, invisible until a click is needed', async () => {
    const api = fakeTurnstile()
    const { result } = mount()
    let extra: unknown
    await act(async () => { extra = await result.current.challenge() })
    expect(extra).toEqual([{ headers: { [TOKEN_HEADER]: 't1' } }])
    expect(api.render.mock.calls[0][1]).toMatchObject({ sitekey: '0xKEY', execution: 'execute', appearance: 'interaction-only' })
  })

  it('draws a fresh token for each action on the same widget (a token works once)', async () => {
    const api = fakeTurnstile()
    const { result } = mount()
    let first: unknown, second: unknown
    await act(async () => { first = await result.current.challenge() })
    await act(async () => { second = await result.current.challenge() })
    expect(first).toEqual([{ headers: { [TOKEN_HEADER]: 't1' } }])
    expect(second).toEqual([{ headers: { [TOKEN_HEADER]: 't2' } }])
    expect(api.render).toHaveBeenCalledTimes(1)
    expect(api.reset).toHaveBeenCalledTimes(1)
  })

  it('turns a failed check into an error the sign-in form can show', async () => {
    const api = fakeTurnstile()
    api.execute.mockImplementation(() => { api.fail() })
    const { result } = mount()
    await expect(act(async () => { await result.current.challenge() })).rejects.toThrow(/could not confirm you are human/)
  })

  it('removes the widget when the page goes away', async () => {
    const api = fakeTurnstile()
    const view = mount()
    await act(async () => { await view.result.current.challenge() })
    view.unmount()
    expect(api.remove).toHaveBeenCalledWith('w1')
  })

  it('carries on without a token if Cloudflare cannot be loaded, leaving the server to decide', async () => {
    delete window.turnstile
    const { result } = mount()
    const pending = result.current.challenge()
    const script = document.head.querySelector('script[src*="challenges.cloudflare.com"]') as HTMLScriptElement
    expect(script).toBeTruthy()
    script.onerror?.(new Event('error'))
    expect(await pending).toEqual([])
    script.remove()
  })
})
