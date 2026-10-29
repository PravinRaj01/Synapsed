import { Mail } from 'lucide-react'
import { toast } from 'sonner'
import { Card } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { useSetWeeklyEmail, useWeeklyEmail } from '@/lib/notifications'

/** Whether to get the weekly email. Personal: it applies to the person, not the workspace. */
export function NotificationsCard() {
  const prefs = useWeeklyEmail()
  const save = useSetWeeklyEmail()
  if (prefs.isLoading) return <Skeleton className="h-40 w-full" />
  if (prefs.isError) return <Card><p role="alert" className="text-sm text-negative">{prefs.error.message}</p></Card>
  const on = prefs.data?.weekly_email ?? false
  return (
    <Card className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><Mail className="size-4" aria-hidden /></span>
        <div>
          <h2 className="text-base font-semibold text-ink">Weekly email</h2>
          <p className="mt-0.5 text-sm text-muted">Once a week, on Monday: what changed in your campaigns, your top themes and any sources waiting for review. Nothing is sent in a week with nothing to say.</p>
        </div>
      </div>
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-inner bg-inner px-4 py-3 text-sm text-ink">
        <span>Email me every week</span>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={save.isPending}
          onChange={(e) => save.mutate(e.target.checked, {
            onSuccess: (r) => toast.success(r.weekly_email ? 'You will get the weekly email.' : 'The weekly email is off.'),
            onError: (err) => toast.error(err instanceof Error ? err.message : 'That could not be saved.'),
          })}
          className="size-5 accent-[var(--accent)]"
        />
      </label>
      <p className="text-xs text-muted">Each email has a link that turns it off.</p>
    </Card>
  )
}
