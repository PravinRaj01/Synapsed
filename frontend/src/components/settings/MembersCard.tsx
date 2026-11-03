import { Copy, LogOut, MailPlus, Trash2, UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Field, inputClass } from '@/components/ui/Field'
import { Skeleton } from '@/components/ui/Skeleton'
import { INVITE_ROLES, ROLES, roleLabel, useChangeRole, useInviteMember, useInvites, useMembers, useRemoveMember, useWithdrawInvite, type InviteCreated, type InviteRole, type Member } from '@/lib/members'
import { initials } from '@/lib/session'

const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000))
const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message : fallback)

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success('Link copied.')
  } catch {
    toast.error('Could not copy. Select the link and copy it by hand.')
  }
}

function Row({ member, myRole, workspaceId, onRemove }: { member: Member; myRole: string; workspaceId: string; onRemove: (m: Member) => void }) {
  const change = useChangeRole(workspaceId)
  const manages = myRole === 'owner' || myRole === 'pm'
  const mayChange = manages && !member.is_you && (myRole === 'owner' || member.role !== 'owner') // never your own role (leave instead); only an owner changes an owner
  const options = ROLES.filter((r) => myRole === 'owner' || r.value !== 'owner')
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-xs font-semibold text-accent" aria-hidden>{initials({ name: member.name, email: member.email ?? '' })}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{member.name}{member.is_you && <span className="ml-2 text-xs font-normal text-muted">(you)</span>}</p>
        <p className="truncate text-xs text-muted">{member.email ?? 'No email on file'}</p>
      </div>
      {mayChange ? (
        <select
          aria-label={`Role for ${member.name}`}
          value={member.role}
          disabled={change.isPending}
          onChange={(e) => {
            const next = e.target.value as Member['role'] // read now: the select goes back to the saved role until the list is fetched again
            change.mutate({ userId: member.user_id, role: next }, {
              onSuccess: () => toast.success(`${member.name} is now ${roleLabel(next)}.`),
              onError: (err) => fail(err, 'The role was not changed.'),
            })
          }}
          className="h-9 rounded-full border border-line bg-inner px-3 text-sm text-ink outline-none focus:border-accent"
        >
          {options.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      ) : (
        <Chip tone={member.role === 'owner' ? 'accent' : 'neutral'}>{roleLabel(member.role)}</Chip>
      )}
      {member.is_you ? (
        <Button size="sm" variant="ghost" onClick={() => onRemove(member)} aria-label="Leave this workspace"><LogOut className="size-3.5" aria-hidden /> Leave</Button>
      ) : (
        mayChange && <Button size="sm" variant="ghost" onClick={() => onRemove(member)} aria-label={`Remove ${member.name}`}><Trash2 className="size-3.5" aria-hidden /> Remove</Button>
      )}
    </li>
  )
}

/** Who is in the workspace and what each can do; owners and PMs also invite people and manage invites. */
export function MembersCard({ workspaceId, myRole }: { workspaceId: string; myRole: string | undefined }) {
  const manages = myRole === 'owner' || myRole === 'pm'
  const members = useMembers(workspaceId)
  const invites = useInvites(workspaceId, manages)
  const invite = useInviteMember(workspaceId)
  const withdraw = useWithdrawInvite(workspaceId)
  const remove = useRemoveMember(workspaceId)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InviteRole>('researcher')
  const [made, setMade] = useState<{ to: string; result: InviteCreated } | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)

  async function send(to: string, as: InviteRole) {
    try {
      const result = await invite.mutateAsync({ email: to, role: as })
      const saved = result.invite.email // as the server kept it (lower case), not as it was typed
      setMade({ to: saved, result })
      setEmail('')
      toast.success(result.emailed ? `Invite sent to ${saved}.` : `Invite made for ${saved}. The email could not be sent: share the link yourself.`)
    } catch (e) {
      fail(e, 'The invite was not sent.')
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (email.trim()) void send(email.trim(), role)
  }

  async function confirmRemove() {
    if (!removing) return
    try {
      await remove.mutateAsync(removing.user_id)
      toast.success(removing.is_you ? 'You left the workspace.' : `${removing.name} was removed.`)
      setRemoving(null)
    } catch (e) {
      setRemoving(null)
      fail(e, 'That could not be done.')
    }
  }

  if (members.isLoading) return <Skeleton className="h-64 w-full" />
  if (members.isError) return <Card><p role="alert" className="text-sm text-negative">{members.error.message}</p></Card>
  const list = members.data ?? []
  const picked = INVITE_ROLES.find((r) => r.value === role)

  return (
    <div className="space-y-6">
      <Card className="space-y-1" role="region" aria-label="Members">
        <h2 className="text-base font-semibold text-ink">People in this workspace</h2>
        <p className="text-sm text-muted">{list.length} {list.length === 1 ? 'person' : 'people'}. Each can do what their role allows, everywhere in the workspace.</p>
        <ul className="divide-y divide-line pt-2">
          {list.map((m) => <Row key={m.user_id} member={m} myRole={myRole ?? 'viewer'} workspaceId={workspaceId} onRemove={setRemoving} />)}
        </ul>
      </Card>

      {manages && (
        <Card className="space-y-4" role="region" aria-label="Invite someone">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><UserPlus className="size-4" aria-hidden /></span>
            <div>
              <h2 className="text-base font-semibold text-ink">Invite someone</h2>
              <p className="mt-0.5 text-sm text-muted">Type their email and choose a role. They get a link that works once and expires in 7 days. They sign in, or create an account, with that address.</p>
            </div>
          </div>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Email address"><input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoComplete="off" /></Field>
            <Field label="Role" hint={picked?.can}>
              <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as InviteRole)}>
                {INVITE_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </Field>
            <Button type="submit" loading={invite.isPending} disabled={!email.trim()}><MailPlus className="size-4" aria-hidden /> Send invite</Button>
          </form>
          {made && (
            <div role="status" className="space-y-2 rounded-inner bg-inner p-4 text-sm">
              <p className="text-ink">{made.result.emailed ? <>Sent to <strong>{made.to}</strong>.</> : <>The email could not be sent. Share this link with <strong>{made.to}</strong> yourself.</>}</p>
              <div className="flex items-center gap-2">
                <input readOnly aria-label="Invite link" className={`${inputClass} h-9`} value={made.result.link} onFocus={(e) => e.currentTarget.select()} />
                <Button type="button" size="sm" variant="secondary" onClick={() => void copy(made.result.link)}><Copy className="size-3.5" aria-hidden /> Copy link</Button>
              </div>
              <p className="text-xs text-muted">This is the only time the link is shown. If it is lost, invite them again.</p>
            </div>
          )}
        </Card>
      )}

      {manages && (
        <Card className="space-y-1" role="region" aria-label="Open invites">
          <h2 className="text-base font-semibold text-ink">Waiting to join</h2>
          {invites.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : invites.isError ? (
            <p role="alert" className="text-sm text-negative">{invites.error.message}</p>
          ) : (invites.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">No open invites. People you invite appear here until they join.</p>
          ) : (
            <ul className="divide-y divide-line">
              {(invites.data ?? []).map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{i.email}</p>
                    <p className="text-xs text-muted">{roleLabel(i.role)} · expires in {daysLeft(i.expires_at)} {daysLeft(i.expires_at) === 1 ? 'day' : 'days'}</p>
                  </div>
                  <Button size="sm" variant="secondary" disabled={invite.isPending} onClick={() => void send(i.email, i.role)} aria-label={`Send again to ${i.email}`}>Send again</Button>
                  <Button size="sm" variant="ghost" loading={withdraw.isPending && withdraw.variables === i.id} onClick={() => withdraw.mutate(i.id, { onSuccess: () => toast.success(`Invite to ${i.email} withdrawn.`), onError: (e) => fail(e, 'It could not be withdrawn.') })} aria-label={`Withdraw the invite to ${i.email}`}>Withdraw</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.is_you ? 'Leave this workspace?' : `Remove ${removing?.name}?`}
        confirmLabel={removing?.is_you ? 'Leave the workspace' : 'Remove them'}
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => void confirmRemove()}
      >
        {removing?.is_you ? 'You lose access to its campaigns and sources until someone invites you again.' : 'They lose access to its campaigns and sources. Nothing they added is deleted, and you can invite them again.'}
      </ConfirmDialog>
    </div>
  )
}
