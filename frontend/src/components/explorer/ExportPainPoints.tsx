import { Download } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { downloadText } from '@/lib/download'
import type { Filters } from '@/lib/explorer'
import { fetchAllInsights, painPointsCsv } from '@/lib/painPointExport'
import { fileSlug } from '@/lib/report'

/** Download every pain point that matches the filters (all pages, not just this one) as a spreadsheet. */
export function ExportPainPoints({ campaignId, campaign, filters, total }: { campaignId: string; campaign: string; filters: Filters; /** How many match now; nothing to export at 0. */ total: number }) {
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const rows = await fetchAllInsights(campaignId, filters)
      downloadText(`${fileSlug(campaign)}-pain-points.csv`, painPointsCsv(rows), 'text/csv')
    } catch (e) {
      toast.error(`The pain points could not be downloaded. ${e instanceof Error ? e.message : ''}`.trim())
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="secondary" size="sm" className="h-10" loading={busy} disabled={total === 0} onClick={save} aria-label={`Download the ${total} matching pain points as CSV`}>
      {!busy && <Download className="size-3.5" aria-hidden />} CSV
    </Button>
  )
}
