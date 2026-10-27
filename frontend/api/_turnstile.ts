// A Cloudflare Turnstile check in front of the routes that sign someone in, create an account or send an email.
// Without it anyone can script those routes through /neon-auth: password guessing, fake accounts, and mail sent from
// our sender. The check only runs when TURNSTILE_SECRET_KEY is set, so previews and local development are unaffected.

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
export const TOKEN_HEADER = 'x-turnstile-token'

// Prefixes of the auth service's routes that need a token. Verifying a code (email-otp/verify-email) and the OAuth
// return (callback/...) do not: they cannot be used to start anything.
const CHALLENGED = ['sign-in/', 'sign-up/', 'email-otp/send', 'send-verification-email', 'forget-password', 'request-password-reset', 'reset-password']

/** The route as the auth service would route it: no case, no doubled or edge slashes. */
export function normalizePath(path: string): string {
  return path.toLowerCase().replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '')
}

export function needsChallenge(method: string, path: string): boolean {
  if (method.toUpperCase() === 'OPTIONS') return false
  const route = normalizePath(path)
  return CHALLENGED.some((prefix) => route.startsWith(prefix) || route === prefix.replace(/\/$/, ''))
}

type Verdict = 'ok' | 'bad' | 'unreachable'

async function verify(token: string, secret: string, ip: string | null, fetchImpl: typeof fetch): Promise<Verdict> {
  const body = new URLSearchParams({ secret, response: token })
  if (ip) body.set('remoteip', ip)
  try {
    const res = await fetchImpl(VERIFY_URL, { method: 'POST', body })
    if (!res.ok) return 'unreachable'
    const result = (await res.json()) as { success?: boolean }
    return result.success === true ? 'ok' : 'bad'
  } catch {
    return 'unreachable'
  }
}

/** A refusal to send back, or null when the request may go on to the auth service. */
export async function challengeFailure(request: Request, path: string, secret: string | undefined, fetchImpl: typeof fetch = fetch): Promise<Response | null> {
  if (!secret || !needsChallenge(request.method, path)) return null
  const token = request.headers.get(TOKEN_HEADER)
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null
  const verdict: Verdict = token && token.length <= 2048 ? await verify(token, secret, ip, fetchImpl) : 'bad'
  if (verdict === 'ok') return null
  if (verdict === 'unreachable') return Response.json({ code: 'CAPTCHA_UNAVAILABLE', message: 'We could not run the human check just now. Please try again in a moment.' }, { status: 503 })
  return Response.json({ code: 'CAPTCHA_FAILED', message: 'We could not confirm you are human. Reload the page and try again.' }, { status: 403 })
}
