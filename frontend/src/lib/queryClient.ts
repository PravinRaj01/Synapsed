import { MutationCache, QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ApiError } from './errors'

const FALLBACK = 'Something went wrong. Please try again.'

const showing = (message: string) =>
  toast.getToasts().some((t) => 'type' in t && t.type === 'error' && typeof t.title === 'string' && t.title.includes(message))

/**
 * The app-wide toast for a change that failed: one failure, one toast.
 *
 * It runs for every mutation, including those whose hook has its own `onError` (a rollback, say). It waits a tick, so a
 * screen that shows its own toast for the error (often with more to say, such as which card stayed where) goes first,
 * and then stays quiet if a toast with that message is already up.
 */
export function toastFailedChange(error: unknown) {
  const message = error instanceof Error && error.message ? error.message : FALLBACK
  setTimeout(() => {
    if (!showing(message)) toast.error(message)
  }, 0)
}

export function makeQueryClient() {
  return new QueryClient({
    mutationCache: new MutationCache({ onError: toastFailedChange }),
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        // Reuse what was fetched in the last 30 s when a page opens again: every call costs the API's CPU allowance.
        // A change still refreshes what it touches at once (the mutations invalidate their keys).
        staleTime: 30_000,
        // A 4xx will not get better by asking again; a 5xx or a dropped connection might.
        retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 2,
      },
    },
  })
}
