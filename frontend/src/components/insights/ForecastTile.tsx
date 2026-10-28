import { useMemo } from 'react'
import { ForecastChart } from '@/components/lab/ForecastChart'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { Skeleton } from '@/components/ui/Skeleton'
import type { Nudge, Tile } from '@/lib/dashboard'
import { forecastRows, trendText, useForecast } from '@/lib/scenario'
import { PHONE_ARRANGE, TileFrame, WIDE_ARRANGE } from './TileFrame'

type Props = {
  tile: Tile
  campaignId: string
  wide: boolean
  onRemove: () => void
  onNudge: (how: Nudge) => void
  onMove: (direction: -1 | 1) => void
}

/** A forecast as a tile: the weekly history and the forecast with its range, always labelled an estimate. It covers the whole campaign, so the page filters do not narrow it. */
export function ForecastTile({ tile, campaignId, wide, onRemove, onNudge, onMove }: Props) {
  const cfg = tile.forecast
  const forecast = useForecast(campaignId, {
    metric: cfg?.metric ?? 'insights',
    themeId: cfg?.theme_id ?? '',
    segmentId: cfg?.segment_id ?? '',
    horizon: cfg?.horizon_weeks ?? 4,
    narrative: cfg?.narrative ?? false,
    resourceIds: cfg?.resource_ids ?? [],
  })
  const f = forecast.data
  const rows = useMemo(() => (f ? forecastRows(f) : []), [f])
  const trend = f ? trendText(f) : null
  return (
    <TileFrame
      title={tile.title ?? 'Forecast'}
      badge={<Chip tone="warning" className="shrink-0">Estimate</Chip>}
      draggable={wide}
      arrange={wide ? WIDE_ARRANGE : PHONE_ARRANGE}
      onNudge={onNudge}
      onMove={onMove}
      onRemove={onRemove}
    >
      {forecast.isLoading ? (
        <div role="status" aria-label="Loading the forecast"><Skeleton className="h-48 w-full" /></div>
      ) : forecast.isError ? (
        <div className="py-8 text-center">
          <p role="alert" className="text-sm text-negative">{forecast.error.message}</p>
          <Button className="mt-3" size="sm" onClick={() => void forecast.refetch()}>Try again</Button>
        </div>
      ) : f && rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">There are no pain points for this selection yet, so there is nothing to chart.</p>
      ) : f ? (
        <div className="flex h-full min-h-0 flex-col gap-2">
          {trend && <p className="shrink-0 text-sm font-medium text-ink">{trend}</p>}
          <div className="min-h-32 flex-1"><ForecastChart forecast={f} rows={rows} /></div>
          <p className="shrink-0 text-xs text-muted">{f.note} {cfg?.resource_ids?.length ? `From ${cfg.resource_ids.length} chosen ${cfg.resource_ids.length === 1 ? 'source' : 'sources'}.` : 'Covers the whole campaign.'}</p>
        </div>
      ) : null}
    </TileFrame>
  )
}
