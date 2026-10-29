import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { ExecutiveReportView } from '@/components/executive/ExecutiveReport'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ListCardSkeleton, Loading } from '@/components/ui/Skeleton'
import { ApiError } from '@/lib/errors'
import { useSharedReport } from '@/lib/shares'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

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

/** A report someone shared by link: read-only, no sign-in, no app around it. */
export default function Shared() {
  const { token = '' } = useParams()
  const shared = useSharedReport(token)
  useNoIndex()

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="/" className="text-lg font-semibold text-ink">Synapsed</Link>
        {shared.data && (
          <p className="text-xs text-muted">
            Read-only copy{shared.data.shared_by ? `, shared by ${shared.data.shared_by}` : ''} on {day(shared.data.shared_at)}. This link works until {day(shared.data.expires_at)}.
          </p>
        )}
      </header>

      {shared.isError ? (
        <Card className="py-14 text-center">
          <h1 className="text-lg font-semibold text-ink">
            {shared.error instanceof ApiError && shared.error.status === 404 ? 'This link is not valid any more' : 'The report could not be loaded'}
          </h1>
          <p role="alert" className="mx-auto mt-2 max-w-md text-sm text-muted">
            {shared.error instanceof ApiError && shared.error.status === 404
              ? 'It may have expired or been revoked. Ask the person who sent it for a new link.'
              : shared.error.message}
          </p>
          {!(shared.error instanceof ApiError && shared.error.status === 404) && <Button className="mt-4" onClick={() => shared.refetch()}>Try again</Button>}
        </Card>
      ) : !shared.data ? (
        <Loading label="Loading the report"><ListCardSkeleton rows={6} /></Loading>
      ) : (
        <ExecutiveReportView report={shared.data.report} />
      )}
    </main>
  )
}
