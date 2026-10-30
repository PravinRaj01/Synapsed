import * as Menu from '@radix-ui/react-dropdown-menu'
import { Bell, CheckCheck, ClipboardCheck, TrendingUp } from 'lucide-react'
import { useNavigate } from 'react-router'
import { relativeDay } from '@/lib/dates'
import { badgeText, bellLabel, useMarkAllRead, useNotifications } from '@/lib/notifications'
import { cn } from '@/lib/cn'
import { useCampaign } from '@/stores/campaign'

/** The bell in the top bar: what changed in the chosen campaign and what is waiting for a decision. */
export function NotificationBell() {
  const { campaignId } = useCampaign()
  const { data } = useNotifications(campaignId)
  const markRead = useMarkAllRead()
  const navigate = useNavigate()
  if (!campaignId) return null
  const unread = data?.unread ?? 0
  const badge = badgeText(unread)
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={bellLabel(unread)} className="relative grid size-10 shrink-0 place-items-center rounded-full border border-line bg-card text-ink shadow-card">
        <Bell className="size-4" aria-hidden />
        {badge && (
          <span aria-hidden className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold text-white">{badge}</span>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} collisionPadding={12} className="anim-menu z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-card border border-line bg-card p-2 shadow-lift">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <p className="text-sm font-semibold text-ink">Notifications</p>
            {unread > 0 && (
              <Menu.Item onSelect={(e) => { e.preventDefault(); markRead.mutate() }} className="flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-xs text-muted outline-none data-[highlighted]:bg-inner data-[highlighted]:text-ink">
                <CheckCheck className="size-3.5" aria-hidden /> Mark all read
              </Menu.Item>
            )}
          </div>
          <Menu.Separator className="my-1 h-px bg-line" />
          {!data?.items.length ? (
            <p className="px-3 py-6 text-center text-sm text-muted">Nothing new. Changes show here after each analysis.</p>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              {data.items.map((n) => {
                const Icon = n.kind === 'review' ? ClipboardCheck : TrendingUp
                return (
                  <Menu.Item key={n.id} onSelect={() => n.link && navigate(n.link)} className="flex cursor-pointer items-start gap-3 rounded-inner px-3 py-2.5 outline-none data-[highlighted]:bg-inner">
                    <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-full', n.unread ? 'bg-accent-tint text-accent' : 'bg-inner text-muted')}><Icon className="size-3.5" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm', n.unread ? 'font-medium text-ink' : 'text-muted')}>{n.title}</span>
                      {n.body && <span className="mt-0.5 block text-xs text-muted">{n.body}</span>}
                      <span className="mt-0.5 block text-xs text-muted">{relativeDay(n.created_at)}{n.unread ? ' · new' : ''}</span>
                    </span>
                  </Menu.Item>
                )
              })}
            </div>
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
