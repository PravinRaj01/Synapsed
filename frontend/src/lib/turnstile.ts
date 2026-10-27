import { useCallback, useEffect, useRef } from 'react'

// Cloudflare Turnstile: proves a person (not a script) is behind a sign-in or sign-up. The proxy at /neon-auth checks the
// token (see api/_turnstile.ts). The widget stays invisible unless Cloudflare needs a click. Tokens work once, so every
// action asks for a new one. With no site key configured (local development, previews) nothing is loaded or sent.

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
export const TOKEN_HEADER = 'x-turnstile-token'
const WAIT_MS = 30_000

type Widget = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string
  execute: (id: string) => void
  reset: (id: string) => void
  remove: (id: string) => void
}
declare global {
  interface Window {
    turnstile?: Widget
  }
}

const siteKey = () => (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || undefined

let loading: Promise<Widget> | null = null
function loadWidget(): Promise<Widget> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise<Widget>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile did not start')))
    script.onerror = () => {
      loading = null // a blocker or a dropped connection: allow another try
      reject(new Error('Turnstile could not be loaded'))
    }
    document.head.appendChild(script)
  })
  return loading
}

/**
 * Attach `box` to an element near the form and call `challenge()` before each sign-in, sign-up or code request: it
 * resolves to extra arguments for the auth client (a headers object carrying a fresh token), or to nothing when the
 * check is not configured or could not load (the server then decides, and says so if it needed one).
 */
export function useChallenge() {
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | null>(null)
  const waiting = useRef<{ resolve: (token: string) => void; reject: (error: Error) => void } | null>(null)

  useEffect(
    () => () => {
      if (widget.current) window.turnstile?.remove(widget.current)
      widget.current = null
    },
    [],
  )

  const challenge = useCallback(async (): Promise<[] | [{ headers: Record<string, string> }]> => {
    const key = siteKey()
    if (!key || !box.current) return []
    let turnstile: Widget
    try {
      turnstile = await loadWidget()
    } catch {
      return []
    }
    const token = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The human check took too long. Please try again.')), WAIT_MS)
      waiting.current = { resolve: (t) => (clearTimeout(timer), resolve(t)), reject: (e) => (clearTimeout(timer), reject(e)) }
      if (widget.current === null) {
        widget.current = turnstile.render(box.current!, {
          sitekey: key,
          execution: 'execute', // run only when asked, once per action
          appearance: 'interaction-only', // invisible unless Cloudflare needs the person to click
          callback: (t: string) => waiting.current?.resolve(t),
          'error-callback': () => {
            waiting.current?.reject(new Error('We could not confirm you are human. Reload the page and try again.'))
            return true // tells Cloudflare the error is handled
          },
          'timeout-callback': () => waiting.current?.reject(new Error('The human check timed out. Please try again.')),
        })
      } else {
        turnstile.reset(widget.current)
      }
      turnstile.execute(widget.current)
    })
    return [{ headers: { [TOKEN_HEADER]: token } }]
  }, [])

  return { box, challenge }
}
