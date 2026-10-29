import { CHANNELS, type ChannelId } from '@/lib/vaultLogic'
import { cn } from '@/lib/cn'

type Props = {
  total: number
  counts: Record<ChannelId, number>
  value: ChannelId | 'all'
  onChange: (value: ChannelId | 'all') => void
}

/** The collections: every source, then one per channel that has any. A column beside the table; a row of chips on a phone. */
export function CollectionsRail({ total, counts, value, onChange }: Props) {
  const items = [{ id: 'all' as const, label: 'All sources', count: total }, ...CHANNELS.filter((c) => counts[c.id] > 0).map((c) => ({ id: c.id, label: c.label, count: counts[c.id] }))]
  return (
    <nav aria-label="Collections" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0 lg:pb-0">
      <h2 className="sr-only">Collections</h2>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={value === item.id}
          onClick={() => onChange(item.id)}
          className={cn(
            'flex shrink-0 items-center justify-between gap-3 rounded-full px-4 py-2 text-left text-sm transition-colors lg:rounded-inner',
            value === item.id ? 'bg-ink text-ink-contrast' : 'bg-card text-ink shadow-card hover:bg-inner lg:bg-transparent lg:shadow-none',
          )}
        >
          <span>{item.label}</span>
          <span className={cn('text-xs', value === item.id ? 'text-ink-contrast/80' : 'text-muted')}>{item.count}</span>
        </button>
      ))}
    </nav>
  )
}
