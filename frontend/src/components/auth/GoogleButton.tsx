import { Button } from '@/components/ui/Button'
import { authClient } from '@/lib/auth'

type Props = { callbackPath: string; challenge: () => Promise<unknown[]>; onError: (message: string) => void }

/** "or" divider and the Continue with Google button, shared by sign-in and sign-up. */
export function GoogleButton({ callbackPath, challenge, onError }: Props) {
  async function start() {
    try {
      const { error } = await authClient.signIn.social({ provider: 'google', callbackURL: `${window.location.origin}${callbackPath}` }, ...((await challenge()) as []))
      if (error) onError(error.message ?? 'Google sign-in is not available right now.')
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Google sign-in is not available right now.')
    }
  }
  return (
    <>
      <div className="my-4 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
      <Button type="button" variant="secondary" className="w-full" onClick={start}>Continue with Google</Button>
    </>
  )
}
