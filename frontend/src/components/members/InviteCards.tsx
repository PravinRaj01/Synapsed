import { MailCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ROLES, roleLabel, useAcceptInvite, type MyInvite } from '@/lib/members'

/** Invites sent to the signed-in person's own email: join with one press, no link needed. */
export function InviteCards({ invites }: { invites: MyInvite[] }) {
  const accept = useAcceptInvite()
  if (invites.length === 0) return null
  return (
    <section aria-label="Invitations" className="space-y-3">
      {invites.map((i) => (
        <Card key={i.id} className="flex flex-wrap items-center gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><MailCheck className="size-5" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-ink">{i.invited_by_name ? `${i.invited_by_name} invited you to ${i.workspace_name}` : `You are invited to ${i.workspace_name}`}</h2>
            <p className="text-sm text-muted">As {roleLabel(i.role)}. {ROLES.find((r) => r.value === i.role)?.can}</p>
          </div>
          <Button
            loading={accept.isPending && accept.variables && 'id' in accept.variables && accept.variables.id === i.id}
            onClick={() => accept.mutate({ id: i.id }, {
              onSuccess: () => toast.success(`You joined ${i.workspace_name}.`),
              onError: (e) => toast.error(e instanceof Error ? e.message : 'The invite could not be accepted.'),
            })}
          >
            Join {i.workspace_name}
          </Button>
        </Card>
      ))}
    </section>
  )
}
