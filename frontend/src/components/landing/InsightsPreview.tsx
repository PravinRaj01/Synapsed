import { X } from 'lucide-react'
import { useState } from 'react'
import { Legend } from '@/components/insights/ChartTile'
import { ChartView } from '@/components/insights/ChartView'
import { Chip } from '@/components/ui/Chip'
import { SAMPLE } from '@/landing/sample'
import { colorsFor } from '@/lib/charts'

const { byTheme, bySegment } = SAMPLE.charts

/** Two charts from the Insights Studio. Click a bar on the left and the chart beside it narrows to that theme, as the dashboard filters do. */
export default function InsightsPreview() {
  const [picked, setPicked] = useState<string | null>(null)
  const right = bySegment[picked ?? ''] ?? bySegment['']
  const names = right.result.series.map((s) => s.name)
  const toggle = (label: string) => setPicked((p) => (p === label ? null : label))
  return (
    <div className="space-y-3 text-left">
      <div className="flex min-h-7 flex-wrap items-center gap-2 text-xs text-muted" aria-live="polite">
        {picked ? (
          <>
            <span>Showing only:</span>
            <button type="button" onClick={() => setPicked(null)} aria-label={`Remove the filter ${picked}`}>
              <Chip tone="accent">{picked} <X className="size-3" aria-hidden /></Chip>
            </button>
          </>
        ) : (
          <span>Click a bar to filter the other chart.</span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section aria-label={byTheme.spec.title ?? 'Themes'} className="rounded-card border border-line bg-card p-4 shadow-card">
          <h3 className="text-sm font-semibold text-ink">{byTheme.spec.title}</h3>
          <div className="mt-2"><ChartView spec={byTheme.spec} result={byTheme.result} height={280} onPick={toggle} picked={picked ? [picked] : []} /></div>
        </section>
        <section aria-label="Sentiment by customer segment" className="rounded-card border border-line bg-card p-4 shadow-card">
          <h3 className="text-sm font-semibold text-ink">Sentiment by customer segment</h3>
          <div className="mt-2"><ChartView spec={right.spec} result={right.result} height={280} /></div>
          <Legend names={names} colors={colorsFor(names)} />
        </section>
      </div>
    </div>
  )
}
