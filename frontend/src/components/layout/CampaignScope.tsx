import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Layers } from 'lucide-react'
import { useEffect } from 'react'
import { useCampaigns } from '@/lib/campaigns'
import { cn } from '@/lib/cn'
import { useCampaign } from '@/stores/campaign'
import { useCanManage } from '@/lib/workspaces'
import { useNewCampaign } from '@/stores/newCampaign'

const NONE: never[] = [] // a stable empty list: a fresh [] each render would re-run the effect below forever

/**
 * The Global Campaign Scope: one choice here filters every page. Falls back to the first campaign if the saved one is gone.
 * `block` is the phone layout: a full-width row of its own under the top bar, with the word Campaign beside the name.
 */
export function CampaignScope({ block = false }: { block?: boolean }) {
  const { data, isLoading, isError } = useCampaigns()
  const campaigns = data ?? NONE
  const { campaignId, setCampaign } = useCampaign()
  const showNewCampaign = useNewCampaign((s) => s.show)
  const canManage = useCanManage() // new campaigns are for an owner or PM
  const active = campaigns.find((c) => c.id === campaignId)

  useEffect(() => {
    if (isLoading || isError) return // a failed load says nothing about which campaigns exist: keep the saved choice
    if (!active) setCampaign(campaigns[0]?.id ?? null)
  }, [isLoading, isError, active, campaigns, setCampaign])

  return (
    <Menu.Root>
      <Menu.Trigger data-tour="campaign" className={cn('flex h-10 min-w-0 items-center gap-2 rounded-full border border-line bg-card px-4 text-sm font-medium text-ink shadow-card', block ? 'w-full' : 'max-w-[14rem]')} aria-label="Campaign scope">
        <Layers className="size-4 shrink-0 text-accent" aria-hidden />
        {block && <span className="shrink-0 text-xs font-normal text-muted">Campaign</span>}
        <span className="truncate">{isLoading ? 'Loading…' : (active?.name ?? 'No campaign')}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted', block && 'ml-auto')} aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={8} className={cn('anim-menu z-50 min-w-60 rounded-card border border-line bg-card p-2 shadow-lift', block && 'w-[var(--radix-dropdown-menu-trigger-width)]')}>
          <Menu.Label className="px-3 py-1.5 text-xs font-medium text-muted">Campaign</Menu.Label>
          {campaigns.map((c) => (
            <Menu.Item key={c.id} onSelect={() => setCampaign(c.id)} className="flex cursor-pointer items-center justify-between gap-3 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner">
              <span className="truncate">{c.name}</span>
              {c.id === active?.id && <Check className="size-4 text-accent" aria-hidden />}
            </Menu.Item>
          ))}
          {!isLoading && campaigns.length === 0 && <p className="px-3 py-2 text-sm text-muted">Nothing here yet. Create your first campaign to begin.</p>}
          {canManage && <Menu.Separator className="my-1 h-px bg-line" />}
          {canManage && <Menu.Item onSelect={showNewCampaign} className="cursor-pointer rounded-inner px-3 py-2 text-sm font-medium text-accent outline-none data-[highlighted]:bg-inner">
            New campaign
          </Menu.Item>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
