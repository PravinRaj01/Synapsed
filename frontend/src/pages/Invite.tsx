import { MailCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { ApiError } from '@/lib/errors'
import { ROLES, roleLabel, useAcceptInvite, useInvitePreview } from '@/lib/members'
import { clearPendingInvite, keepPendingInvite } from '@/lib/pendingInvite'
import { useSession, useSignOut } from '@/lib/session'

/** Keep search engines away from a page whose address is the secret. */
function useNoIndex() {
  useEffect(() => {
    const tag = document.createElement('meta')
    tag.name = 'robots'
    tag.content = 'noindex, nofollow'
    document.head.appendChild(tag)
    return () => tag.remove()
  }, [])
}

const GONE: Record<string, string> = {
  expired: 'This invite has expired. Ask the person who sent it to invite you again.',
  used: 'This invite has already been used. If that was you, you are in: open the dashboard.',
  revoked: 'This invite was withdrawn. Ask the person who sent it to invite you again.',
}

/** An invite link: what it is for, then sign in or create an account with the address it was sent to, then join. Public until the last step. */
export default function Invite() {
  useNoIndex()
  const { token } = useParams()
  const navigate = useNavigate()
  const session = useSession()
  const preview = useInvitePreview(token)
  const accept = useAcceptInvite()
  const signOut = useSignOut()
  const [problem, setProblem] = useState<string | null>(null)
  const signedIn = !!session.data
  const open = preview.data?.state === 'open'

  // Signed out: remember the link, so signing in or up (which always lands on the dashboard) comes straight back here.
  useEffect(() => {
    if (token && open && session.isSuccess && !session.data) keepPendingInvite(token)
  }, [token, open, session.isSuccess, session.data])

  async function join() {
    if (!token) return
    setProblem(null)
    try {
      await accept.mutateAsync({ token })
      clearPendingInvite()
      toast.success(`You joined ${preview.data?.workspace_name}.`)
      navigate('/dashboard', { replace: true })
    } catch (e) {
      setProblem(e instanceof ApiError || e instanceof Error ? e.message : 'The invite could not be accepted.')
    }
  }

  let body
  if (preview.isLoading || session.isLoading) {
    body = <Skeleton className="h-48 w-full" />
  } else if (preview.isError || !preview.data) {
    body = (
      <>
        <h1 className="text-xl font-semibold text-ink">This invite link is not valid</h1>
        <p className="text-sm text-muted">It may have been copied wrongly. Ask the person who invited you to send it again.</p>
        <Link to={signedIn ? '/dashboard' : '/'} className="text-sm font-medium text-accent hover:underline">{signedIn ? 'Open the dashboard' : 'Go to the home page'}</Link>
      </>
    )
  } else if (!open) {
    body = (
      <>
        <h1 className="text-xl font-semibold text-ink">{preview.data.workspace_name}</h1>
        <p className="text-sm text-muted">{GONE[preview.data.state] ?? 'This invite cannot be used.'}</p>
        <Link to={signedIn ? '/dashboard' : '/login'} className="text-sm font-medium text-accent hover:underline">{signedIn ? 'Open the dashboard' : 'Sign in'}</Link>
      </>
    )
  } else {
    const { workspace_name: workspace, invited_by_name: by, role } = preview.data
    const can = ROLES.find((r) => r.value === role)?.can
    body = (
      <>
        <h1 className="text-xl font-semibold text-ink">{by ? `${by} invited you to join ${workspace}` : `You are invited to join ${workspace}`}</h1>
        <p className="text-sm text-muted">You would join as <strong className="text-ink">{roleLabel(role)}</strong>. {can}</p>
        {signedIn ? (
          <>
            <p className="rounded-inner bg-inner px-4 py-3 text-sm text-ink">You are signed in as <strong>{session.data?.email}</strong>. The invite works only for the address it was sent to.</p>
            {problem && <p role="alert" className="text-sm text-negative">{problem}</p>}
            <div className="flex flex-wrap gap-2">
              <Button loading={accept.isPending} onClick={() => void join()}>Join {workspace}</Button>
              {problem && /different email/i.test(problem) && <Button variant="secondary" loading={signOut.isPending} onClick={() => signOut.mutate()}>Use a different account</Button>}
            </div>
          </>
        ) : (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-ink">
              <li>Sign in, or create an account, with the email address this invite was sent to.</li>
              <li>You come straight back here to join.</li>
            </ol>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => navigate('/login')}>Sign in</Button>
              <Button variant="secondary" onClick={() => navigate('/signup')}>Create an account</Button>
            </div>
          </>
        )}
      </>
    )
  }

  return (
    <div className="mx-auto w-full max-w-lg px-4 py-12 sm:py-20">
      <Card className="space-y-4 p-6 sm:p-8">
        <span className="grid size-11 place-items-center rounded-full bg-accent-tint text-accent"><MailCheck className="size-5" aria-hidden /></span>
        {body}
      </Card>
    </div>
  )
}
