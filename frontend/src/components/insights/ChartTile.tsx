import * as Menu from '@radix-ui/react-dropdown-menu'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { axisLabel, colorsFor, describeSpec, foldSlices, hasData, toTable, type ChartResult, type ChartSpec } from '@/lib/charts'
import { clickToFilter, FILTER_FIELDS, ownFilterCount, type Cross, type Filter, type Nudge, type Tile } from '@/lib/dashboard'
import type { TileQuery } from '@/lib/useChartTiles'
import type { components } from '@/api/schema'
import { ChartView } from './ChartView'
import { FilterMenu, optionsFor, valuesOf, withFilter } from './FilterBar'
import { TileFrame, PHONE_ARRANGE, WIDE_ARRANGE } from './TileFrame'

type Facets = components['schemas']['FacetsOut']
const item = 'flex cursor-pointer items-center gap-2 rounded-inner px-3 py-2 text-sm text-ink outline-none data-[highlighted]:bg-inner'

export function Legend({ names, colors }: { names: string[]; colors: string[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Legend">
      {names.map((n, i) => (
        <li key={n} className="flex items-center gap-1.5 text-xs text-ink">
          <span className="size-2.5 rounded-full" style={{ background: colors[i] }} aria-hidden />
          {n}
        </li>
      ))}
    </ul>
  )
}

/** A chart's numbers as a table. When the others can be filtered from it, each row's name is a button: the keyboard way to click a bar. */
export function DataTable({ title, spec, result, onPick, picked }: { title: string; spec: ChartSpec; result: ChartResult; onPick?: (label: string, additive: boolean) => void; picked: string[] }) {
  const pie = spec.type === 'pie'
  const shown = pie ? foldSlices(result) : result
  const stacked = spec.type === 'stacked_bar' || result.series.length > 1
  const table = toTable(shown, axisLabel(spec.x), stacked && spec.type !== 'line')
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{title}</caption>
        <thead className="text-xs text-muted">
          <tr className="border-b border-line">
            {table.head.map((h, i) => (
              <th key={h} scope="col" className={i === 0 ? 'py-2 pr-4 font-medium' : 'py-2 pr-4 text-right font-medium'}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.body.map((row) => (
            <tr key={row[0]} className="border-b border-line last:border-0">
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="py-2 pr-4 font-normal text-ink">
                    {onPick && !(pie && cell === 'Other') ? (
                      <button type="button" onClick={(e) => onPick(cell, e.ctrlKey || e.metaKey)} aria-pressed={picked.includes(cell.toLowerCase())} aria-label={`Filter the other charts to ${cell}`} className="rounded text-left hover:underline">{cell}</button>
                    ) : (
                      cell
                    )}
                  </th>
                ) : (
                  <td key={i} className="py-2 pr-4 text-right tabular-nums text-ink">{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type Props = {
  tile: Tile
  /** The spec the chart really runs (with the page and click filters applied), or null when nothing can match. */
  spec: ChartSpec | null
  query: TileQuery | undefined
  cross: Cross | null
  facets: Facets | undefined
  wide: boolean
  /** Clicking a bar, slice or point: filter the other charts to it (or clear it). */
  onCross: (next: Cross | null) => void
  onChange: (change: Partial<Tile>) => void
  onRemove: () => void
  onNudge: (how: Nudge) => void
  onMove: (direction: -1 | 1) => void
  onFullScreen: () => void
  /** Owners and PMs only: build this chart into the campaign's workflow and open the builder. */
  onOpenInBuilder?: () => void
}

/** A chart on the dashboard: its title and what it counts, its own filters, a chart or table view, and a menu. */
export function ChartTile({ tile, spec, query, cross, facets, wide, onCross, onChange, onRemove, onNudge, onMove, onFullScreen, onOpenInBuilder }: Props) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [editing, setEditing] = useState(false)
  const result = query?.data
  const title = tile.title ?? tile.spec?.title ?? 'Chart'
  const own = tile.spec?.filters ?? []
  const filterCount = ownFilterCount(tile)
  const picked = cross && cross.sourceId === tile.id && cross.values ? cross.values : cross?.sourceId === tile.id && cross.since ? [cross.since] : []
  const onPick = tile.spec ? (label: string, additive: boolean) => onCross(clickToFilter(tile, label, cross, additive)) : undefined
  const pie = tile.spec?.type === 'pie'
  const shown = result && pie ? foldSlices(result) : result
  const legendNames = shown ? (pie ? shown.x : shown.series.map((s) => s.name)) : []
  const legend = legendNames.length > 1 || pie

  const setFilters = (filters: Filter[]) => tile.spec && onChange({ spec: { ...tile.spec, filters } })

  return (
    <TileFrame
      title={title}
      subtitle={[tile.prompt ? `You asked: “${tile.prompt}”` : null, result && spec ? describeSpec(spec, result.measure) : null].filter(Boolean).join(' · ') || undefined}
      badge={filterCount > 0 && <span className="shrink-0 rounded-full bg-accent-tint px-2 py-0.5 text-xs font-normal text-accent">{filterCount} {filterCount === 1 ? 'filter' : 'filters'}</span>}
      draggable={wide}
      arrange={wide ? WIDE_ARRANGE : PHONE_ARRANGE}
      onNudge={onNudge}
      onMove={onMove}
      onRemove={onRemove}
      actions={
        <>
          <Menu.Item className={item} onSelect={onFullScreen}>Open full screen</Menu.Item>
          <Menu.Item className={item} onSelect={() => setView(view === 'chart' ? 'table' : 'chart')}>{view === 'chart' ? 'Show as a table' : 'Show as a chart'}</Menu.Item>
          <Menu.Item className={item} onSelect={() => setEditing((e) => !e)}>{editing ? 'Hide this chart’s filters' : 'Filter this chart'}</Menu.Item>
          {onOpenInBuilder && <Menu.Item className={item} onSelect={onOpenInBuilder}>Open in the builder</Menu.Item>}
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        {editing && (
          <div role="group" aria-label={`Filters for ${title}`} className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5 rounded-inner bg-inner p-2">
            <span className="text-xs text-muted">Only this chart:</span>
            {FILTER_FIELDS.map((field) => (
              <FilterMenu key={field} field={field} options={optionsFor(field, facets)} selected={valuesOf(own, field)} onChange={(values) => setFilters(withFilter(own, field, values))} />
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1">
          {!spec ? (
            <p className="grid h-full place-items-center px-4 text-center text-sm text-muted">No data matches these filters. Loosen one of them, or clear the filters above.</p>
          ) : query?.isError ? (
            <div className="grid h-full place-items-center text-center">
              <div>
                <p role="alert" className="text-sm text-negative">{query.error.message}</p>
                <Button className="mt-3" size="sm" onClick={() => void query.refetch()}>Try again</Button>
              </div>
            </div>
          ) : !result ? (
            <div role="status" aria-label={`Loading ${title}`} aria-busy="true" className="h-full"><Skeleton className="h-full min-h-24 w-full" /></div>
          ) : !hasData(result) ? (
            <p className="grid h-full place-items-center text-center text-sm text-muted">Nothing to chart for this view.</p>
          ) : view === 'chart' ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="min-h-0 flex-1"><ChartView spec={spec} result={result} height="fill" onPick={onPick} picked={picked} /></div>
              {legend && <Legend names={legendNames} colors={colorsFor(pie ? legendNames.map((_, i) => `slice${i}`) : legendNames)} />}
            </div>
          ) : (
            <DataTable title={title} spec={spec} result={result} onPick={onPick} picked={picked} />
          )}
        </div>
      </div>
    </TileFrame>
  )
}
