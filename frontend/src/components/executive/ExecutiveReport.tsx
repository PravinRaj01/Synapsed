import { Download, FileText, Printer, RefreshCw } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardTitle, InnerCard } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { ListCardSkeleton, Loading } from '@/components/ui/Skeleton'
import { ORDER, QUADRANT_HINT, healthTone, savePdf, useExecutiveReport, useRefreshExecutiveReport, type ExecutiveReport as Report } from '@/lib/executive'
import { fileSlug } from '@/lib/report'
import { useCanManage } from '@/lib/workspaces'
import { SendToNotion } from '@/components/share/SendToNotion'
import { ShareDialog } from '@/components/share/ShareDialog'

const HORIZON_LABEL = { now: 'Now', next: 'Next', later: 'Later' } as const

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <InnerCard>
      <p className="text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 text-xs text-muted">{label}</p>
    </InnerCard>
  )
}

function Health({ report }: { report: Report }) {
  const { health } = report
  return (
    <Card data-pdf-block>
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Executive report</p>
          <h2 className="mt-1 text-xl font-semibold text-ink">{report.campaign}</h2>
          <p className="mt-0.5 text-sm text-muted">{new Date(report.generated_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="text-right" aria-label="Product health score">
          <p className="text-xs font-medium text-muted">Product health</p>
          <p className="text-4xl font-semibold tabular-nums text-ink">{health.score ?? '–'}<span className="text-base font-normal text-muted"> / 100</span></p>
          {health.label && <Chip tone={healthTone(health.score)} className="mt-1">{health.label}</Chip>}
        </div>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-muted">
        How it is worked out: {health.formula}{' '}
        {health.score !== null && <>Here, {health.negative} of {health.insights} pain points and requests are negative, which weigh {health.weighted_negative} against the score.</>}
      </p>
    </Card>
  )
}

function Numbers({ report }: { report: Report }) {
  const n = report.numbers
  return (
    <Card data-pdf-block>
      <CardTitle>In numbers</CardTitle>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Approved sources" value={n.sources} />
        <Stat label="Pain points and requests" value={n.insights} />
        <Stat label="Themes" value={n.themes} />
        <Stat label="Critical (severity 4 or 5)" value={n.critical} />
        <Stat label="Feature requests" value={n.feature_requests} />
        <Stat label="Customer segments" value={n.segments} />
      </div>
    </Card>
  )
}

function Summary({ report }: { report: Report }) {
  return (
    <Card data-pdf-block>
      <CardTitle>Summary</CardTitle>
      {report.summary ? (
        <>
          <p className="mt-2 text-sm leading-relaxed text-ink">{report.summary}</p>
          <p className="mt-2 text-xs text-muted">Written by an AI model from the figures on this page. Any figure it states is checked against them.</p>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">A written summary is not available right now. The figures on this page stand on their own.</p>
      )}
    </Card>
  )
}

function TopThemes({ report }: { report: Report }) {
  return (
    <Card data-pdf-block>
      <CardTitle>What customers raise most</CardTitle>
      <ol className="mt-3 space-y-4">
        {report.top_themes.map((t, i) => (
          <li key={t.id} className="flex gap-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold text-white" style={{ background: t.color }} aria-hidden>{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h4 className="text-sm font-semibold text-ink">{t.label}</h4>
                <span className="text-xs text-muted">Impact {Math.round(t.business_impact)} / 100 · {t.frequency} {t.frequency === 1 ? 'mention' : 'mentions'}</span>
                {t.horizon && <Chip tone="accent">{HORIZON_LABEL[t.horizon]}</Chip>}
              </div>
              {t.recommendation && (
                <p className="mt-1 text-sm text-ink"><span className="font-medium">Recommendation: </span>{t.recommendation}{t.detail ? `. ${t.detail}` : ''}</p>
              )}
              <p className="mt-1 text-xs text-muted">
                Evidence: {t.quotes} {t.quotes === 1 ? 'quote' : 'quotes'} from {t.sources} {t.sources === 1 ? 'source' : 'sources'}
                {t.confidence_score !== null && <>, confidence {t.confidence_score} of 10</>}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** Only shown when the team has written personas; a report without them has no such section. */
function WhoIsAffected({ report }: { report: Report }) {
  const personas = report.personas ?? []
  if (personas.length === 0) return null
  return (
    <Card data-pdf-block>
      <CardTitle>Who is affected</CardTitle>
      <p className="mt-0.5 text-xs text-muted">Customer groups written up from this research, with their share of all pain points and requests.</p>
      <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {personas.map((p) => (
          <li key={`${p.segment}:${p.name}`}>
            <InnerCard className="h-full" aria-label={p.name}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 break-words text-sm font-semibold text-ink">{p.name}</p>
                <span className="shrink-0 text-xs tabular-nums text-muted">{p.share}%</span>
              </div>
              <p className="text-xs text-muted">{p.segment} · {p.pain_points} {p.pain_points === 1 ? 'pain point' : 'pain points'}</p>
              {p.frustrations.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-ink">
                  {p.frustrations.map((f) => <li key={f}>{f}</li>)}
                </ul>
              )}
            </InnerCard>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Matrix({ report }: { report: Report }) {
  if (report.matrix.length === 0) return null
  return (
    <Card data-pdf-block>
      <CardTitle>Priority matrix</CardTitle>
      <p className="mt-0.5 text-xs text-muted">Each roadmap card by its impact and how easy it is. Quick wins are the place to start. I is impact and E is ease, both out of 10.</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {ORDER.map((key) => {
          const cell = QUADRANT_HINT[key]
          const items = report.matrix.filter((m) => m.quadrant === key)
          return (
            <InnerCard key={key} aria-label={cell.label}>
              <p className="text-sm font-semibold text-ink">{cell.label}</p>
              <p className="text-xs text-muted">{cell.hint}</p>
              {items.length === 0 ? (
                <p className="mt-2 text-xs text-muted">Nothing here.</p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {items.map((m) => (
                    <li key={m.id} className="flex items-baseline justify-between gap-2 text-sm text-ink">
                      <span className="min-w-0 break-words">{m.title}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">I {m.impact_score} · E {m.ease_score}</span>
                    </li>
                  ))}
                </ul>
              )}
            </InnerCard>
          )
        })}
      </div>
    </Card>
  )
}

function Plan({ report }: { report: Report }) {
  if (report.numbers.roadmap_items === 0) return null
  return (
    <Card data-pdf-block>
      <CardTitle>Now, next, later</CardTitle>
      <p className="mt-0.5 text-xs text-muted">What each card covers is counted from the evidence. It is not a forecast of results.</p>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {(['now', 'next', 'later'] as const).map((h) => (
          <InnerCard key={h} aria-label={HORIZON_LABEL[h]}>
            <p className="text-sm font-semibold text-ink">{HORIZON_LABEL[h]}</p>
            {report.plan[h].length === 0 ? (
              <p className="mt-2 text-xs text-muted">Nothing planned.</p>
            ) : (
              <ul className="mt-2 space-y-3">
                {report.plan[h].map((p) => (
                  <li key={p.id}>
                    <p className="text-sm font-medium text-ink">{p.title}</p>
                    <p className="mt-0.5 text-xs text-muted">{p.outcome}</p>
                  </li>
                ))}
              </ul>
            )}
          </InnerCard>
        ))}
      </div>
    </Card>
  )
}

/** The report as a page to read, print or save as a PDF. */
export function ExecutiveReportView({ report, share, preview }: { report: Report; share?: ReactNode; /** On the public page: no Download, Print or Share. */ preview?: boolean }) {
  const page = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (!page.current) return
    setSaving(true)
    try {
      await savePdf(page.current, `${fileSlug(report.campaign)}-executive-report.pdf`)
    } catch {
      toast.error('The PDF could not be made. You can still use Print and choose "Save as PDF".')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-4">
      {!preview && <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
        <Button variant="secondary" size="sm" disabled={saving} onClick={save}>
          {saving ? <FileText className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />} {saving ? 'Making the PDF…' : 'Download PDF'}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          <Printer className="size-3.5" aria-hidden /> Print
        </Button>
        {share}
      </div>}
      <div ref={page} className="space-y-4">
        <Health report={report} />
        <Numbers report={report} />
        <Summary report={report} />
        <TopThemes report={report} />
        <WhoIsAffected report={report} />
        <Matrix report={report} />
        <Plan report={report} />
      </div>
    </div>
  )
}

/** Reload the whole report and write the summary again. The numbers already rebuild on every visit; the summary only changes when the facts do. */
function RefreshReport({ campaignId }: { campaignId: string }) {
  const refresh = useRefreshExecutiveReport(campaignId)
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={refresh.isPending}
      onClick={() => refresh.mutate(undefined, { onSuccess: () => toast.success('The report is up to date.'), onError: (e) => toast.error(e.message) })}
    >
      <RefreshCw className={refresh.isPending ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden /> {refresh.isPending ? 'Refreshing…' : 'Refresh'}
    </Button>
  )
}

export default function ExecutiveReportTab({ campaignId }: { campaignId: string }) {
  const report = useExecutiveReport(campaignId)
  const canManage = useCanManage()
  if (report.isError) {
    return (
      <Card className="py-14 text-center">
        <p role="alert" className="text-sm text-negative">{report.error.message}</p>
        <Button className="mt-4" onClick={() => report.refetch()}>Try again</Button>
      </Card>
    )
  }
  if (!report.data) return <Loading label="Loading the report"><ListCardSkeleton rows={6} /></Loading>
  return (
    <ExecutiveReportView
      report={report.data}
      share={<>{canManage && <RefreshReport campaignId={campaignId} />}{canManage && <SendToNotion campaignId={campaignId} />}{canManage && <ShareDialog campaignId={campaignId} kind="report" />}</>}
    />
  )
}
