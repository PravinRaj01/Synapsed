import { ExecutiveReportView } from '@/components/executive/ExecutiveReport'
import { SAMPLE } from '@/landing/sample'

/** The executive report: the page a stakeholder reads. Without Download, Print and Share, which need an account. */
export default function ReportPreview() {
  return (
    <div className="text-left">
      <ExecutiveReportView report={SAMPLE.report} preview />
    </div>
  )
}
