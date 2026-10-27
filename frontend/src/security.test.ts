import { describe, expect, it } from 'vitest'
import indexHtml from '../index.html?raw'
import vercelJson from '../vercel.json?raw'

function headers(): Record<string, string> {
  const config = JSON.parse(vercelJson) as { headers: { source: string; headers: { key: string; value: string }[] }[] }
  const all = config.headers.find((rule) => rule.source === '/(.*)')
  expect(all, 'a header rule for every path').toBeTruthy()
  return Object.fromEntries(all!.headers.map((h) => [h.key, h.value]))
}

describe('security headers', () => {
  it('only runs scripts from our own origin', () => {
    const csp = headers()['Content-Security-Policy']
    const directive = (name: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `))
    // Our own scripts, plus Cloudflare's human-check script (sign-in); nothing inline, nothing else.
    expect(directive('script-src')).toBe("script-src 'self' https://challenges.cloudflare.com")
    expect(directive('frame-src')).toBe('frame-src https://challenges.cloudflare.com')
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toContain('unsafe-eval')
  })

  it('lets the browser reach only the API, storage and itself', () => {
    const connect = headers()['Content-Security-Policy'].split(';').map((d) => d.trim()).find((d) => d.startsWith('connect-src'))!
    const hosts = connect.split(/\s+/).slice(1).filter((h) => h.startsWith('https://'))
    expect(hosts.length).toBeGreaterThan(0)
    for (const host of hosts) expect(host).toMatch(/^https:\/\/([a-z0-9*-]+\.)*(vercel\.app|neon\.tech)$/)
  })

  it('sends the basic hardening headers', () => {
    const h = headers()
    expect(h['X-Content-Type-Options']).toBe('nosniff')
    expect(h['X-Frame-Options']).toBe('DENY')
    expect(h['Referrer-Policy']).toBeTruthy()
    expect(h['Permissions-Policy']).toContain('microphone=()')
  })

  it('has no inline script in the page, which the policy would block', () => {
    const html = indexHtml
    const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(([, attrs, body]) => !/\bsrc=/.test(attrs) && body.trim())
    expect(inline).toHaveLength(0)
    expect(html).toContain('src="/theme-init.js"')
  })
})
