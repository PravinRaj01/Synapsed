import { useQueryClient } from '@tanstack/react-query'
import { LayoutDashboard } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { addChartTile, addForecastTile } from '@/lib/dashboard'
import { forecastTitle } from '@/lib/scenario'
import { changeDashboard } from '@/lib/studio'
import { useSegments, useThemes } from '@/lib/vault'
import { useCanManage } from '@/lib/workspaces'
import type { NodeState } from '@/lib/workflow/execute'
import { withDefaults, type WNode } from '@/lib/workflow/registry'

/**
 * "Add to Insights Studio" for a Chart or Forecast node. A chart is added as it was drawn in the last run, with the sources
 * and rules it was built on, so run the workflow first. A forecast is added with the settings on the node. Only owners and
 * PMs can, because it changes the dashboard the whole team shares.
 */
export function AddToStudio({ campaignId, node, state }: { campaignId: string; node: WNode; state: NodeState | undefined }) {
  const canManage = useCanManage()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const themes = useThemes(campaignId)
  const segments = useSegments(campaignId)
  const [busy, setBusy] = useState(false)
  if (node.type !== 'chart' && node.type !== 'forecast') return null
  if (!canManage) return null

  const drawn = state?.result?.kind === 'chart' && state.result.result ? state.result : null
  const forecasted = state?.result?.kind === 'forecast' ? state.result : null // a forecast follows its sources, which are known once it has run
  const ready = node.type === 'forecast' ? !!forecasted : !!drawn

  async function add() {
    setBusy(true)
    try {
      const outcome = await changeDashboard(queryClient, campaignId, (doc) => {
        if (node.type === 'chart' && drawn) return addChartTile(doc, { spec: drawn.spec, title: drawn.spec.title ?? null })
        const c = withDefaults(node as Extract<WNode, { type: 'forecast' }>)
        const theme = themes.data?.find((t) => t.id === c.theme_id)?.label
        const segment = segments.data?.find((s) => s.id === c.segment_id)?.name
        return addForecastTile(doc, { metric: c.metric, theme_id: c.theme_id, segment_id: c.segment_id, horizon_weeks: c.horizon_weeks, narrative: false, resource_ids: forecasted?.scope ?? [] }, forecastTitle(c.metric, c.horizon_weeks, theme, segment))
      })
      if (!outcome.added) {
        toast.error('The dashboard already has the most tiles it can hold. Remove one in the Insights Studio first.')
        return
      }
      toast.success(node.type === 'chart' ? 'Chart added to the Insights Studio.' : 'Forecast added to the Insights Studio.', { action: { label: 'Open it', onClick: () => navigate('/roadmap/insights') } })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'It could not be added.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Add to Insights Studio" className="space-y-1.5">
      <Button size="sm" variant="secondary" onClick={() => void add()} loading={busy} disabled={!ready}><LayoutDashboard className="size-3.5" aria-hidden /> Add to Insights Studio</Button>
      <p className="text-xs text-muted">
        {!ready ? 'Run the workflow first, then add what you see.' : 'Adds this to the dashboard your team shares, limited to the same sources.'}
      </p>
    </section>
  )
}
