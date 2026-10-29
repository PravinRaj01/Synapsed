import { Check, Copy, Link2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardTitle, InnerCard } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { inputClass } from '@/components/ui/Field'
import { LIFETIMES, linkState, useCreateShareLink, useRevokeShareLink, useShareLinks, type ShareLink } from '@/lib/shares'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function Row({ link, onRevoke, revoking }: { link: ShareLink; onRevoke: () => void; revoking: boolean }) {
  const state = linkState(link)
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <div className="min-w-0">
        <span className="text-ink">Made {day(link.created_at)}</span>
        <span className="text-muted">
          {' · '}
          {state === 'active' ? `works until ${day(link.expires_at)}` : state === 'revoked' ? 'revoked' : `ended ${day(link.expires_at)}`}
          {' · '}
          {link.last_opened_at ? `last opened ${day(link.last_opened_at)}` : 'not opened yet'}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Chip tone={state === 'active' ? 'positive' : 'neutral'}>{state === 'active' ? 'Active' : state === 'revoked' ? 'Revoked' : 'Expired'}</Chip>
        {state === 'active' && (
          <Button variant="secondary" size="sm" loading={revoking} onClick={onRevoke} aria-label={`Revoke the link made ${day(link.created_at)}`}>
            Revoke
          </Button>
        )}
      </div>
    </li>
  )
}

/** Make, copy and revoke read-only links to the report. Only owners and product managers see it. */
export function SharePanel({ campaignId }: { campaignId: string }) {
  const links = useShareLinks(campaignId)
  const create = useCreateShareLink(campaignId)
  const revoke = useRevokeShareLink(campaignId)
  const [days, setDays] = useState<number>(30)
  const [fresh, setFresh] = useState<{ url: string; expires: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const make = () =>
    create.mutate(days, {
      onSuccess: (made) => {
        setFresh({ url: made.url, expires: made.expires_at })
        setCopied(false)
      },
      onError: (e) => toast.error(e instanceof Error ? e.message : 'The link could not be made.'),
    })

  const copy = async () => {
    if (!fresh) return
    try {
      await navigator.clipboard.writeText(fresh.url)
      setCopied(true)
    } catch {
      toast.error('Copying was blocked. Select the link and copy it by hand.')
    }
  }

  return (
    <Card className="print:hidden">
      <div className="flex items-center gap-2">
        <Link2 className="size-4 text-muted" aria-hidden />
        <CardTitle>Share with someone outside Synapsed</CardTitle>
      </div>
      <p className="mt-1 text-xs text-muted">
        A link shows this report as it is right now, read-only, with no sign-in. Later changes do not appear in it. Anyone who has the link can read it until it ends or you revoke it.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-ink">
          Works for
          <select className="h-9 rounded-full border border-line bg-inner px-3 text-sm text-ink" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {LIFETIMES.map((d) => (
              <option key={d} value={d}>{d} days</option>
            ))}
          </select>
        </label>
        <Button size="sm" loading={create.isPending} onClick={make}>
          Create link
        </Button>
      </div>

      {fresh && (
        <InnerCard className="mt-3">
          <p className="text-xs text-muted">Copy it now. For safety it is not shown again. It works until {day(fresh.expires)}.</p>
          <div className="mt-2 flex items-center gap-2">
            <input readOnly aria-label="Share link" className={`${inputClass} h-10`} value={fresh.url} onFocus={(e) => e.currentTarget.select()} />
            <Button variant="secondary" size="sm" onClick={copy}>
              {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </InnerCard>
      )}

      {links.data && links.data.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-line pt-3">
          {links.data.map((link) => (
            <Row key={link.id} link={link} revoking={revoke.isPending && revoke.variables === link.id}
              onRevoke={() => revoke.mutate(link.id, { onError: (e) => toast.error(e instanceof Error ? e.message : 'The link was not revoked.') })} />
          ))}
        </ul>
      )}
    </Card>
  )
}
