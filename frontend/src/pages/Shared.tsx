import { Download, FileText, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { ExecutiveReportView } from '@/components/executive/ExecutiveReport'
import { DashboardSnapshot } from '@/components/insights/DashboardSnapshot'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ListCardSkeleton, Loading } from '@/components/ui/Skeleton'
import { ApiError } from '@/lib/errors'
import { fileSlug } from '@/lib/report'
import { useSharedReport, type SharedDashboard } from '@/lib/shares'
import { saveDashboardPdf } from '@/lib/studioPdf'
import { useWide } from '@/lib/useWide'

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

/** A shared dashboard with the same Download PDF and Print the report has. */
function SharedDashboardView({ dashboard }: { dashboard: SharedDashboard }) {
  const wide = useWide()
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      await saveDashboardPdf(dashboard, `${fileSlug(dashboard.campaign)}-dashboard.pdf`)
    } catch {
      toast.error('The PDF could not be made. You can still use Print and choose "Save as PDF".')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
        <Button variant="secondary" size="sm" disabled={saving} onClick={save}>
          {saving ? <FileText className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />} {saving ? 'Making the PDF…' : 'Download PDF'}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          <Printer className="size-3.5" aria-hidden /> Print
        </Button>
      </div>
      <DashboardSnapshot data={dashboard} wide={wide} />
    </div>
  )
}

/** A report or dashboard someone shared by link: read-only, no sign-in, no app around it. */
export default function Shared() {
  const { token = '' } = useParams()
  const shared = useSharedReport(token)
  useNoIndex()
  const invalid = shared.error instanceof ApiError && shared.error.status === 404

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
          <h1 className="text-lg font-semibold text-ink">{invalid ? 'This link is not valid any more' : 'The page could not be loaded'}</h1>
          <p role="alert" className="mx-auto mt-2 max-w-md text-sm text-muted">
            {invalid ? 'It may have expired or been revoked. Ask the person who sent it for a new link.' : shared.error.message}
          </p>
          {!invalid && <Button className="mt-4" onClick={() => shared.refetch()}>Try again</Button>}
        </Card>
      ) : !shared.data ? (
        <Loading label="Loading"><ListCardSkeleton rows={6} /></Loading>
      ) : shared.data.kind === 'dashboard' && shared.data.dashboard ? (
        <SharedDashboardView dashboard={shared.data.dashboard} />
      ) : shared.data.report ? (
        <ExecutiveReportView report={shared.data.report} />
      ) : null}
    </main>
  )
}
