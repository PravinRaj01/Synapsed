import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useState } from 'react'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { colorsFor, foldSlices, type ChartResult, type ChartSpec } from '@/lib/charts'
import { ChartView } from './ChartView'
import { DataTable, Legend } from './ChartTile'

/**
 * One chart across the whole window, with a strip under bar and line charts to zoom in on a stretch of the
 * categories, and the same numbers as a table. Escape or the close button returns to the dashboard.
 */
export function FullScreenChart({ title, spec, result, picked, onPick, onClose }: { title: string; spec: ChartSpec; result: ChartResult; picked: string[]; onPick?: (label: string, additive: boolean) => void; onClose: () => void }) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const pie = spec.type === 'pie'
  const shown = pie ? foldSlices(result) : result
  const names = pie ? shown.x : shown.series.map((s) => s.name)
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} className="anim-dialog fixed inset-3 z-50 flex flex-col rounded-card border border-line bg-card p-5 shadow-lift outline-none sm:inset-6">
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <Dialog.Title className="min-w-0 flex-1 truncate text-lg font-semibold text-ink">{title}</Dialog.Title>
            <SegmentedControl<'chart' | 'table'> label={`${title}: chart or table`} value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} className="[&_button]:px-3 [&_button]:py-1 [&_button]:text-xs" />
            <Dialog.Close aria-label="Close full screen" className="grid size-9 place-items-center rounded-full text-muted hover:bg-inner hover:text-ink">
              <X className="size-5" aria-hidden />
            </Dialog.Close>
          </div>
          <div className="mt-4 min-h-0 flex-1">
            {view === 'chart' ? (
              <div className="flex h-full min-h-0 flex-col">
                <div className="min-h-0 flex-1"><ChartView spec={spec} result={result} height="fill" zoom onPick={onPick} picked={picked} /></div>
                {(names.length > 1 || pie) && <Legend names={names} colors={colorsFor(pie ? names.map((_, i) => `slice${i}`) : names)} />}
              </div>
            ) : (
              <DataTable title={title} spec={spec} result={result} onPick={onPick} picked={picked} />
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
