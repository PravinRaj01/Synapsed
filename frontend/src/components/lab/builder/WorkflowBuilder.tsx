import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Loading, Skeleton } from '@/components/ui/Skeleton'
import { useWide } from '@/lib/useWide'
import { useRun } from '@/lib/workflow/useRun'
import { useWorkflow } from '@/lib/workflow/useWorkflow'
import { WorkflowCanvas } from './WorkflowCanvas'
import { WorkflowList } from './WorkflowList'

function Builder({ campaignId }: { campaignId: string }) {
  const wide = useWide()
  const flow = useWorkflow(campaignId)
  const { doc } = flow
  const run = useRun(campaignId, doc, flow.canvasId)
  const fill = wide ? 'h-[calc(100dvh-var(--header-h))]' : ''

  if (flow.loadError) {
    return (
      <Card className="py-10 text-center">
        <p role="alert" className="text-sm text-negative">{flow.loadError.message}</p>
        <Button className="mt-3" size="sm" onClick={flow.retryLoad}>Try again</Button>
      </Card>
    )
  }
  if (flow.loading || !doc) {
    return <Loading label="Loading the workflow" className={fill}><Skeleton className={wide ? 'h-full w-full rounded-none' : 'h-72 w-full rounded-card'} /></Loading>
  }
  const ready = { ...flow, doc }
  return wide ? (
    <div className={fill} role="group" aria-label="Workflow canvas"><WorkflowCanvas flow={ready} run={run} campaignId={campaignId} /></div>
  ) : (
    <WorkflowList flow={ready} run={run} campaignId={campaignId} />
  )
}

/** The Laboratory's workflow builder. A different campaign starts a fresh one rather than reusing this one's state. */
export default function WorkflowBuilder({ campaignId }: { campaignId: string }) {
  return <Builder key={campaignId} campaignId={campaignId} />
}
