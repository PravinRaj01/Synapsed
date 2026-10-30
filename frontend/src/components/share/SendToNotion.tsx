import { Send } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { useSendReportToNotion } from '@/lib/executive'
import { useIntegrations } from '@/lib/integrations'
import { useActiveWorkspaceId } from '@/lib/workspaces'

/** A "Send to Notion" button for the report's toolbar. It shows only once the workspace has connected Notion and chosen a page. */
export function SendToNotion({ campaignId }: { campaignId: string }) {
  const status = useIntegrations(useActiveWorkspaceId()).data?.notion
  const send = useSendReportToNotion(campaignId)
  if (status?.status !== 'connected') return null
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={send.isPending}
      onClick={() =>
        send.mutate(undefined, {
          onSuccess: ({ url }) => toast.success('Sent to Notion.', { action: { label: 'Open', onClick: () => window.open(url, '_blank', 'noopener') } }),
          onError: (e) => toast.error(e instanceof Error ? e.message : 'Notion did not accept it.'),
        })
      }
    >
      <Send className="size-3.5" aria-hidden /> Send to Notion
    </Button>
  )
}
