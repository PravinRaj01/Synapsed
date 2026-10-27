import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '../api'
import { isLive } from '../lab'

/** The runs this workflow has started (newest first), for opening in the Pipeline view to replay. */
export function useWorkflowRuns(campaignId: string, workflowId: string | null | undefined) {
  return useQuery({
    queryKey: ['runs', campaignId, 'workflow', workflowId],
    enabled: !!workflowId,
    queryFn: () => unwrap(api.GET('/api/v1/runs', { params: { query: { campaign_id: campaignId, workflow_id: workflowId! } } })),
    refetchInterval: (q) => (q.state.data?.some((r) => isLive(r.status)) ? 3000 : false),
  })
}
