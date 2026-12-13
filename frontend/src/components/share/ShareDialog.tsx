import * as Dialog from '@radix-ui/react-dialog'
import { Check, Copy, Share2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { InnerCard } from '@/components/ui/Card'
import { inputClass } from '@/components/ui/Field'
import { LIFETIMES, linkState, useCreateShareLink, useRevokeShareLink, useShareLinks, type DashboardPayload, type ShareKind, type ShareLink } from '@/lib/shares'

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

type Props = {
  campaignId: string
  kind: ShareKind
  /** For a dashboard link: what is on screen, read when the link is made. */
  getDashboard?: () => DashboardPayload
}

/** The popup's content. It is only mounted while the popup is open, so the list is fetched on opening and a new link is forgotten on closing. */
function ShareContent({ campaignId, kind, getDashboard }: Props) {
  const links = useShareLinks(campaignId, kind)
  const create = useCreateShareLink(campaignId, kind)
  const revoke = useRevokeShareLink(campaignId, kind)
  const [days, setDays] = useState<number>(30)
  const [fresh, setFresh] = useState<{ url: string; expires: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const noun = kind === 'dashboard' ? 'dashboard' : 'report'

  const make = () =>
    create.mutate({ days, dashboard: kind === 'dashboard' ? getDashboard?.() : undefined }, {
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
    <>
      <p className="text-sm text-muted">
        A link shows this {noun} as it is right now{kind === 'dashboard' ? ', with the filters you have set' : ''}, read-only, with no sign-in. Later changes do not appear in it. Anyone who has the link can read it until it ends or you revoke it.{kind === 'dashboard' && ' Forecast charts are not included.'}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-ink">
          Works for
          <select className="h-9 rounded-full border border-line bg-inner px-3 text-sm text-ink" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {LIFETIMES.map((d) => (
              <option key={d} value={d}>{d} {d === 1 ? 'day' : 'days'}</option>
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
        <>
          <h3 className="mt-5 text-sm font-semibold text-ink">Links you made</h3>
          <ul className="mt-2 space-y-2">
            {links.data.map((link) => (
              <Row key={link.id} link={link} revoking={revoke.isPending && revoke.variables === link.id}
                onRevoke={() => revoke.mutate(link.id, { onError: (e) => toast.error(e instanceof Error ? e.message : 'The link was not revoked.') })} />
            ))}
          </ul>
        </>
      )}
    </>
  )
}

/** A Share button for the report's toolbar. It opens a popup to make, copy and revoke read-only links. Owners and product managers only. */
export function ShareDialog(props: Props) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button variant="secondary" size="sm">
          <Share2 className="size-3.5" aria-hidden /> Share
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed top-1/2 left-1/2 z-50 max-h-[85dvh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-line bg-card p-6 shadow-lift outline-none">
          <div className="mb-3 flex items-start justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold text-ink">Share with someone outside Synapsed</Dialog.Title>
            <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink"><X className="size-5" aria-hidden /></Dialog.Close>
          </div>
          <ShareContent {...props} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
