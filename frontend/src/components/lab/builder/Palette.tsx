import { cn } from '@/lib/cn'
import { KINDS, PALETTE_ORDER, type NodeType } from '@/lib/workflow/registry'

export const DRAG_TYPE = 'application/x-synapsed-node'

/** The kinds of node to add: drag one onto the canvas, or press it to add it (the keyboard and touch way). */
export function Palette({ onAdd, disabled, full, className }: { onAdd: (type: NodeType) => void; disabled: boolean; full: boolean; className?: string }) {
  return (
    <nav aria-label="Add a node" className={cn('flex flex-col gap-1 rounded-card border border-line bg-card p-2 shadow-card', className)}>
      <p className="px-2 pt-1 pb-0.5 text-xs font-medium text-muted">{full ? 'This workflow is full' : disabled ? 'Look only' : 'Add a node'}</p>
      {PALETTE_ORDER.map((type) => {
        const kind = KINDS[type]
        const Icon = kind.icon
        return (
          <button
            key={type}
            type="button"
            disabled={disabled || full}
            draggable={!disabled && !full}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_TYPE, type)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onClick={() => onAdd(type)}
            title={kind.blurb}
            aria-label={`Add ${kind.label}`}
            className="flex items-center gap-2 rounded-inner px-2 py-1.5 text-left text-sm text-ink transition-colors outline-none hover:bg-inner focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><Icon className="size-3.5" aria-hidden /></span>
            {kind.label}
          </button>
        )
      })}
    </nav>
  )
}
