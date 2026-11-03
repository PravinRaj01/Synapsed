import { Map as MapIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { buttonVariants } from '@/components/ui/buttonVariants'
import { NextSteps } from '@/components/ui/NextSteps'
import { IceHelp } from '@/components/ui/ScoringHelp'
import { BoardSkeleton, FadeIn, Loading } from '@/components/ui/Skeleton'
import { horizonLabel, untouchedCards, type Horizon } from '@/lib/board'
import { useMoveItem, useRewordCards, useRoadmap } from '@/lib/roadmap'
import { useActiveWorkspaceId, useCanManage, useWorkspaces } from '@/lib/workspaces'
import { useWide } from '@/lib/useWide'
import { Board } from './Board'
import { ItemDrawer } from './ItemDrawer'

/** The third tab of the Roadmap page: the Now / Next / Later board, and a card's panel with its PRDs. */
export default function BoardTab({ campaignId }: { campaignId: string }) {
  const roadmap = useRoadmap(campaignId)
  const move = useMoveItem(campaignId)
  const reword = useRewordCards(campaignId)
  const canManage = useCanManage()
  const activeId = useActiveWorkspaceId()
  const product = useWorkspaces().data?.find((w) => w.id === activeId)?.domain
  const wide = useWide()
  const [openId, setOpenId] = useState<string | null>(null)
  const items = roadmap.data ?? []
  // A link such as /roadmap/board?card=<id> (from the pain-point explorer) opens that card's panel once the board has loaded.
  const [params, setParams] = useSearchParams()
  const wanted = params.get('card')
  useEffect(() => {
    if (!wanted || !roadmap.data) return
    if (roadmap.data.some((i) => i.id === wanted)) setOpenId(wanted)
    setParams((p) => { const next = new URLSearchParams(p); next.delete('card'); return next }, { replace: true })
  }, [wanted, roadmap.data, setParams])
  const open = items.find((i) => i.id === openId) ?? null // the live card, so a saved edit shows in its own panel

  async function onMove(id: string, horizon: Horizon) {
    const item = items.find((i) => i.id === id)
    try {
      await move.mutateAsync({ id, horizon })
      toast.success(`Moved to ${horizonLabel(horizon)}.`)
    } catch (e) {
      toast.error(`${item ? `"${item.title}" stayed in ${horizonLabel(item.horizon)}. ` : ''}${e instanceof Error ? e.message : 'The move was not saved.'}`)
    }
  }

  async function rewordAll() {
    try {
      await reword.mutateAsync()
      toast.success('Cards reworded.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The cards could not be reworded.')
    }
  }

  if (roadmap.isLoading) return <Loading label="Loading the board"><BoardSkeleton /></Loading>
  if (roadmap.isError) {
    return (
      <Card className="py-12 text-center">
        <p role="alert" className="text-sm text-negative">{roadmap.error.message}</p>
        <Button className="mt-3" size="sm" onClick={() => roadmap.refetch()}>Try again</Button>
      </Card>
    )
  }
  if (items.length === 0) {
    return (
      <NextSteps icon={<MapIcon className="size-6" aria-hidden />} title="No roadmap items yet" actions={<Link to="/vault" className={buttonVariants({ variant: 'accent' })}>Open the Knowledge Vault</Link>}>
        The analysis proposes one item for each problem theme. Approve sources and run it in the Knowledge Vault.
      </NextSteps>
    )
  }
  return (
    <FadeIn>
      <p className="mb-4 text-sm text-muted">
        {items.length} {items.length === 1 ? 'item' : 'items'}, highest ICE first in each column.{' '}
        {wide ? 'Drag a card to another column, or open it to edit it and write its PRD.' : 'Open a card to edit it and write its PRD; use its menu to move it.'} <IceHelp />
      </p>
      {canManage && untouchedCards(items).length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-inner bg-inner px-4 py-3">
          <p className="text-sm text-ink">
            {untouchedCards(items).length === 1 ? 'One card is' : `${untouchedCards(items).length} cards are`} named after the customer problem. Reword {untouchedCards(items).length === 1 ? 'it' : 'them'} as work on {product ? <strong>{product}</strong> : 'your product'}? Scores and columns stay as they are.
          </p>
          <Button size="sm" variant="secondary" loading={reword.isPending} onClick={rewordAll}>Reword cards</Button>
        </div>
      )}
      <Board items={items} draggable={wide && canManage} readOnly={!canManage} onMove={onMove} onOpen={(i) => setOpenId(i.id)} />
      <ItemDrawer item={open} campaignId={campaignId} onClose={() => setOpenId(null)} />
    </FadeIn>
  )
}
