import * as Menu from '@radix-ui/react-dropdown-menu'
import { GripVertical, MoreHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { NUDGE_LABEL, type Nudge } from '@/lib/dashboard'

const item = 'flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[disabled]:cursor-default data-[disabled]:opacity-40 data-[highlighted]:bg-inner'

type Props = {
  title: string
  subtitle?: string
  /** A small note beside the title, such as how many filters the chart has. */
  badge?: ReactNode
  /** Show the grip to drag by (a wide screen, for someone who may rearrange). */
  draggable: boolean
  /** Extra menu entries, above the arranging ones. */
  actions?: ReactNode
  /** Which ways of arranging the tile the menu offers; phones have one column, so only the order and size. */
  arrange: Nudge[] | { order: boolean; size: Nudge[] }
  onNudge: (how: Nudge) => void
  onMove: (direction: -1 | 1) => void
  onRemove?: () => void
  children: ReactNode
}

/** The card around a dashboard tile: a grip, the title, a menu, and the content filling the rest of the space. */
export function TileFrame({ title, subtitle, badge, draggable, actions, arrange, onNudge, onMove, onRemove, children }: Props) {
  const order = !Array.isArray(arrange)
  const nudges = Array.isArray(arrange) ? arrange : arrange.size
  return (
    <section aria-label={title} className="flex h-full min-h-0 flex-col rounded-card border border-line bg-card p-4 shadow-card">
      <div className="flex shrink-0 items-start gap-2">
        {draggable && (
          <span className="tile-drag -ml-1 mt-0.5 grid size-6 shrink-0 cursor-grab place-items-center rounded text-muted hover:bg-inner active:cursor-grabbing" title="Drag to move" aria-hidden>
            <GripVertical className="size-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
            <span className="truncate">{title}</span>
            {badge}
          </h3>
          {subtitle && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{subtitle}</p>}
        </div>
        <Menu.Root>
          <Menu.Trigger aria-label={`Options for ${title}`} className="grid size-8 shrink-0 place-items-center rounded-full text-muted outline-none hover:bg-inner hover:text-ink focus-visible:ring-2 focus-visible:ring-accent">
            <MoreHorizontal className="size-4" aria-hidden />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" sideOffset={6} className="anim-menu z-50 min-w-52 rounded-card border border-line bg-card p-2 shadow-lift">
              {actions}
              {actions && <Menu.Separator className="my-1 h-px bg-line" />}
              <Menu.Label className="px-3 py-1.5 text-xs font-medium text-muted">Arrange</Menu.Label>
              {order && (
                <>
                  <Menu.Item className={item} onSelect={() => onMove(-1)}>Move up</Menu.Item>
                  <Menu.Item className={item} onSelect={() => onMove(1)}>Move down</Menu.Item>
                </>
              )}
              {nudges.map((how) => (
                <Menu.Item key={how} className={item} onSelect={() => onNudge(how)}>{NUDGE_LABEL[how]}</Menu.Item>
              ))}
              {onRemove && (
                <>
                  <Menu.Separator className="my-1 h-px bg-line" />
                  <Menu.Item className={cn(item, 'text-negative')} onSelect={onRemove}>Remove from dashboard</Menu.Item>
                </>
              )}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <div className="mt-3 min-h-0 flex-1">{children}</div>
    </section>
  )
}

export const WIDE_ARRANGE: Nudge[] = ['left', 'right', 'up', 'down', 'wider', 'narrower', 'taller', 'shorter']
export const PHONE_ARRANGE = { order: true, size: ['taller', 'shorter'] as Nudge[] }
