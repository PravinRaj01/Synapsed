import { SegmentHeatmap } from '@/components/report/SegmentHeatmap'
import { ThemesTable } from '@/components/report/ThemesTable'
import { SAMPLE } from '@/landing/sample'

const nothing = () => {}

/** The Problem Space Report: themes ranked, and which customer groups raise them. Rows do not open: their quotes come from the server. */
export default function ProblemPreview() {
  return (
    <div className="space-y-4 text-left">
      <ThemesTable themes={SAMPLE.themes} onOpenSource={nothing} expandable={false} />
      <SegmentHeatmap themes={SAMPLE.themes} />
    </div>
  )
}
