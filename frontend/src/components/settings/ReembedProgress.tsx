import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { percentDone, useAiModels, useKeepReembedMoving, type ModelSettings } from '@/lib/aiModels'

const SETTINGS = '/settings/ai-models'

/**
 * Re-reading the workspace's sources with new AI models: a bar, what it means, and (on any member's open page) the steps
 * that move it along (#341). `inSettings` shows an owner the button to continue after it stopped; elsewhere they get a
 * link to Settings instead.
 */
export function ReembedProgress({ workspaceId, settings, inSettings = false }: { workspaceId: string; settings: ModelSettings; inSettings?: boolean }) {
  const { mutate, isPending } = useKeepReembedMoving(workspaceId, settings)
  if (settings.reembed_state === 'idle') return null
  const running = settings.reembed_state === 'running'
  const percent = percentDone(settings)
  return (
    <div className="space-y-2 rounded-inner bg-inner p-3" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-sm font-medium text-ink">
        <RefreshCw className={running ? 'size-4 animate-spin text-accent' : 'size-4 text-negative'} aria-hidden />
        {running ? 'Re-reading your sources with the new AI models' : 'Re-reading stopped'}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Re-reading progress">
        <div className="h-full rounded-full bg-accent-gradient transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted">
        {settings.reembed_done.toLocaleString()} of {settings.reembed_total.toLocaleString()} passages and pain points ({percent}%).
        {' '}Chat, search and analysis come back when it finishes{running ? '; keeping this page open moves it along' : ''}.
      </p>
      {!running && (
        <div className="space-y-2">
          <p role="alert" className="text-xs text-negative wrap-anywhere">{settings.reembed_error ?? 'The model did not answer.'}</p>
          {settings.can_manage && inSettings ? (
            <Button size="sm" variant="secondary" loading={isPending} onClick={() => mutate()}>Continue from where it stopped</Button>
          ) : settings.can_manage ? (
            <Link className="text-xs text-accent hover:underline" to={SETTINGS}>Continue it in Settings, AI models</Link>
          ) : (
            <p className="text-xs text-muted">An owner can continue it in Settings, AI models.</p>
          )}
        </div>
      )}
    </div>
  )
}

/** On the pages a re-embed pauses (Chat, the Vault): nothing at all unless one is under way. */
export function ReembedNotice({ workspaceId, className }: { workspaceId: string; className?: string }) {
  const models = useAiModels(workspaceId)
  const state = models.data?.reembed_state
  if (!models.data || (state !== 'running' && state !== 'failed')) return null
  return (
    <Card className={className}>
      <ReembedProgress workspaceId={workspaceId} settings={models.data} />
    </Card>
  )
}
