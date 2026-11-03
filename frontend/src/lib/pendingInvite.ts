const KEY = 'synapsed-pending-invite'

/**
 * The invite link someone opened before they were signed in. Signing in or up always lands on the dashboard, which sends them back to
 * the invite page while one is waiting here. It lives in this tab only (sessionStorage), and storage can be missing or blocked.
 */
export function pendingInvite(): string | null {
  try {
    return sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function keepPendingInvite(token: string): void {
  try {
    sessionStorage.setItem(KEY, token)
  } catch {
    /* the person can open the link again after signing in */
  }
}

export function clearPendingInvite(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
