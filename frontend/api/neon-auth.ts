import { DEFAULT_UPSTREAM, forward } from './_proxy.js'
import { challengeFailure } from './_turnstile.js'

// vercel.json rewrites /neon-auth/<anything> to /api/neon-auth?path=<anything>.
async function handler(request: Request): Promise<Response> {
  const path = new URL(request.url).searchParams.get('path') ?? ''
  const refusal = await challengeFailure(request, path, process.env.TURNSTILE_SECRET_KEY)
  if (refusal) return refusal
  return forward(request, path, process.env.NEON_AUTH_UPSTREAM || DEFAULT_UPSTREAM)
}

export const GET = handler
export const POST = handler
export const PUT = handler
export const PATCH = handler
export const DELETE = handler
export const OPTIONS = handler
export const HEAD = handler
