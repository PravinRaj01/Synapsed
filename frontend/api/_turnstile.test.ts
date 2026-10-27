import { describe, expect, it, vi } from 'vitest'
import { challengeFailure, needsChallenge, normalizePath } from './_turnstile.js'

const request = (path: string, init: RequestInit = {}) => new Request(`https://synapsed-web.vercel.app/api/neon-auth?path=${encodeURIComponent(path)}`, { method: 'POST', ...init })
const verdict = (body: unknown, ok = true) => vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as unknown as typeof fetch

describe('which routes are challenged', () => {
  it.each(['sign-in/email', 'sign-in/social', 'sign-up/email', 'email-otp/send-verification-otp', 'send-verification-email', 'forget-password', 'request-password-reset'])('%s needs a token', (path) => {
    expect(needsChallenge('POST', path)).toBe(true)
  })

  it.each(['get-session', 'token', 'sign-out', 'email-otp/verify-email', 'callback/google', 'list-sessions'])('%s does not', (path) => {
    expect(needsChallenge('POST', path)).toBe(false)
  })

  it('cannot be dodged by changing the spelling of the route', () => {
    for (const path of ['Sign-In/Email', '/sign-in/email', 'sign-in//email', 'sign-in/email/', '//SIGN-UP///email//']) expect(needsChallenge('POST', path), path).toBe(true)
    expect(normalizePath('//Sign-In///Email/')).toBe('sign-in/email')
  })

  it('lets a browser preflight through', () => {
    expect(needsChallenge('OPTIONS', 'sign-in/email')).toBe(false)
  })
})

describe('challengeFailure', () => {
  it('does nothing without a secret, so previews and local development keep working', async () => {
    const check = vi.fn()
    expect(await challengeFailure(request('sign-in/email'), 'sign-in/email', undefined, check as unknown as typeof fetch)).toBeNull()
    expect(check).not.toHaveBeenCalled()
  })

  it('does not ask Cloudflare about routes that are not challenged', async () => {
    const check = vi.fn()
    expect(await challengeFailure(request('get-session', { method: 'GET' }), 'get-session', 'secret', check as unknown as typeof fetch)).toBeNull()
    expect(check).not.toHaveBeenCalled()
  })

  it('refuses a challenged route with no token', async () => {
    const res = await challengeFailure(request('sign-in/email'), 'sign-in/email', 'secret', verdict({ success: true }))
    expect(res?.status).toBe(403)
    expect((await res!.json()).code).toBe('CAPTCHA_FAILED')
  })

  it('refuses a token Cloudflare rejects', async () => {
    const res = await challengeFailure(request('sign-up/email', { headers: { 'x-turnstile-token': 'bad' } }), 'sign-up/email', 'secret', verdict({ success: false, 'error-codes': ['invalid-input-response'] }))
    expect(res?.status).toBe(403)
  })

  it('lets a good token through and sends Cloudflare the secret, the token and the visitor address', async () => {
    const check = verdict({ success: true })
    const res = await challengeFailure(request('sign-in/email', { headers: { 'x-turnstile-token': 'good', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }), 'sign-in/email', 'shh', check)
    expect(res).toBeNull()
    const [url, init] = (check as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    const sent = init.body as URLSearchParams
    expect(Object.fromEntries(sent)).toEqual({ secret: 'shh', response: 'good', remoteip: '203.0.113.9' })
  })

  it('refuses, with a retryable error, when Cloudflare cannot be reached (it never lets a request through unchecked)', async () => {
    const down = (async () => { throw new Error('network') }) as unknown as typeof fetch
    const res = await challengeFailure(request('sign-in/email', { headers: { 'x-turnstile-token': 't' } }), 'sign-in/email', 'secret', down)
    expect(res?.status).toBe(503)
    expect((await res!.json()).code).toBe('CAPTCHA_UNAVAILABLE')
    const broken = await challengeFailure(request('sign-in/email', { headers: { 'x-turnstile-token': 't' } }), 'sign-in/email', 'secret', verdict({}, false))
    expect(broken?.status).toBe(503)
  })

  it('refuses an oversized token without asking Cloudflare', async () => {
    const check = vi.fn()
    const res = await challengeFailure(request('sign-in/email', { headers: { 'x-turnstile-token': 'x'.repeat(3000) } }), 'sign-in/email', 'secret', check as unknown as typeof fetch)
    expect(res?.status).toBe(403)
    expect(check).not.toHaveBeenCalled()
  })
})
