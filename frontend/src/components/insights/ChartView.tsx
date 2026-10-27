import { Bar, BarChart, Brush, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, LabelList } from 'recharts'
import { clip, colorsFor, foldSlices, formatValue, isHorizontal, shortWeek, toRows, type ChartResult, type ChartSpec } from '@/lib/charts'

const TICK = { fill: 'var(--muted)', fontSize: 11 }
const HEIGHT = 280
const DIM = 0.3 // marks that are not part of the current selection
const ROW = 34 // px per bar in a horizontal bar chart
const BRUSH_FROM = 7 // a zoom strip is only useful with more categories than this

/** The hover card: the category, then each series with its colour and value. Uses the card's own colours so it works in both themes. */
type TipProps = {
  active?: boolean
  payload?: ReadonlyArray<{ dataKey?: unknown; name?: unknown; value?: unknown; color?: string; payload?: { fill?: string } }>
  label?: unknown
  measure: string
}

export function ChartTooltip({ active, payload, label, measure }: TipProps) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-inner border border-line bg-card px-3 py-2 text-xs shadow-lift">
      {label != null && <p className="mb-1 font-medium text-ink">{shortWeek(String(label))}</p>}
      <ul className="space-y-0.5">
        {payload.map((p) => (
          <li key={String(p.dataKey ?? p.name)} className="flex items-center gap-2 text-muted">
            <span className="size-2 rounded-full" style={{ background: p.color ?? p.payload?.fill }} aria-hidden />
            <span>{String(p.name ?? '')}</span>
            <span className="ml-auto pl-3 font-medium text-ink tabular-nums">{formatValue(Number(p.value))}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] text-muted">{measure}</p>
    </div>
  )
}

type Props = {
  spec: ChartSpec
  result: ChartResult
  /** A number of pixels, or 'fill' to take the height of the box it is in (a dashboard tile). */
  height?: number | 'fill'
  /** Called with the label of the bar, slice or point that was clicked; `additive` is true with Ctrl or Cmd held. */
  onPick?: (label: string, additive: boolean) => void
  /** The labels currently selected: every other mark is dimmed. */
  picked?: string[]
  /** Add a strip under the chart to zoom in on a stretch of the categories (full-screen view). */
  zoom?: boolean
}

const additive = (event: unknown) => {
  const e = event as { ctrlKey?: boolean; metaKey?: boolean } | undefined
  return !!(e?.ctrlKey || e?.metaKey)
}

/** One chart drawn from a spec and its result: bar, stacked bar, line or pie. Thin marks, no clutter, labels on the bars. */
export function ChartView({ spec, result, height = HEIGHT, onPick, picked = [], zoom = false }: Props) {
  const names = result.series.map((s) => s.name)
  const colors = colorsFor(names)
  const rows = toRows(result)
  const fill = height === 'fill'
  const tip = <Tooltip cursor={{ fill: 'var(--card-inner)', opacity: 0.6 }} content={(p) => <ChartTooltip active={p.active} payload={p.payload} label={p.label} measure={result.measure} />} />
  const tickFormat = (v: string) => clip(spec.x === 'week' ? shortWeek(v) : v, 18)
  const selecting = picked.length > 0
  const dimmed = (label: string) => selecting && !picked.includes(label.toLowerCase()) && !picked.includes(label)
  const pointer = onPick ? { cursor: 'pointer' } : undefined
  const labelFrom = (data: unknown): string | null => {
    const d = data as { payload?: { x?: unknown; name?: unknown }; name?: unknown; x?: unknown } | null
    const v = d?.payload?.x ?? d?.name ?? d?.payload?.name ?? d?.x
    return typeof v === 'string' ? v : null
  }
  const pick = (data: unknown, _index?: number, event?: unknown) => {
    const label = labelFrom(data)
    if (label && onPick) onPick(label, additive(event))
  }
  const box = (px: number) => (fill ? '100%' : px)
  const wrap = (node: React.ReactNode, minHeight?: number) =>
    fill ? <div className="h-full overflow-y-auto"><div className="h-full" style={{ minHeight: minHeight ?? 180 }}>{node}</div></div> : node

  if (spec.type === 'pie') {
    const folded = foldSlices(result)
    const sliceColors = colorsFor(folded.x.map((_, i) => `slice${i}`))
    const data = folded.x.map((x, i) => ({ name: x, value: folded.series[0]?.values[i] ?? 0, fill: sliceColors[i] }))
    return wrap(
      <ResponsiveContainer width="100%" height={box(typeof height === 'number' ? height : HEIGHT)}>
        <PieChart>
          <Pie isAnimationActive={false} data={data} dataKey="value" nameKey="name" innerRadius="46%" outerRadius="70%" paddingAngle={2} stroke="var(--card)" strokeWidth={2} onClick={onPick ? pick : undefined} style={pointer} label={({ name, percent }) => `${clip(String(name), 12)} ${Math.round((percent ?? 0) * 100)}%`} labelLine={false}>
            {data.map((d) => (
              <Cell key={d.name} fill={d.fill} fillOpacity={dimmed(d.name) ? DIM : 1} />
            ))}
          </Pie>
          {tip}
        </PieChart>
      </ResponsiveContainer>,
    )
  }

  if (spec.type === 'line') {
    return wrap(
      <ResponsiveContainer width="100%" height={box(typeof height === 'number' ? height : HEIGHT)}>
        <LineChart data={rows} margin={{ top: 12, right: 16, bottom: 0, left: -12 }} onClick={onPick ? (state: unknown, event: unknown) => { const l = (state as { activeLabel?: unknown } | null)?.activeLabel; if (typeof l === 'string') onPick(l, additive(event)) } : undefined} style={pointer}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="x" tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickFormatter={tickFormat} minTickGap={16} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} allowDecimals={false} />
          {tip}
          {names.map((n, i) => (
            <Line key={n} isAnimationActive={false} type="monotone" dataKey={n} stroke={colors[i]} strokeWidth={2} dot={{ r: 3, fill: colors[i], stroke: 'var(--card)', strokeWidth: 2 }} activeDot={{ r: 5 }} />
          ))}
          {zoom && rows.length > BRUSH_FROM && <Brush dataKey="x" height={24} stroke="var(--muted)" tickFormatter={tickFormat} />}
        </LineChart>
      </ResponsiveContainer>,
    )
  }

  const stacked = spec.type === 'stacked_bar' || names.length > 1
  const horizontal = isHorizontal(result, spec.x)
  const radius: [number, number, number, number] = horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]
  const tall = horizontal ? Math.max(typeof height === 'number' ? height : HEIGHT, rows.length * ROW + 40) : typeof height === 'number' ? height : HEIGHT
  return wrap(
    <ResponsiveContainer width="100%" height={box(tall)}>
      <BarChart data={rows} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top: horizontal ? 8 : 22, right: 28, bottom: 0, left: horizontal ? 0 : -12 }} barCategoryGap="28%">
        {!horizontal && <CartesianGrid vertical={false} stroke="var(--line)" />}
        {horizontal ? (
          <>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="x" width={132} tick={TICK} tickLine={false} axisLine={false} tickFormatter={tickFormat} />
          </>
        ) : (
          <>
            <XAxis dataKey="x" tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickFormatter={tickFormat} interval={0} />
            <YAxis tick={TICK} tickLine={false} axisLine={false} allowDecimals={false} />
          </>
        )}
        {tip}
        {names.map((n, i) => (
          <Bar key={n} isAnimationActive={false} dataKey={n} stackId={stacked ? 'a' : undefined} fill={colors[i]} stroke="var(--card)" strokeWidth={stacked ? 2 : 0} radius={stacked && i < names.length - 1 ? 0 : radius} maxBarSize={28} onClick={onPick ? pick : undefined} style={pointer}>
            {rows.map((r) => (
              <Cell key={r.x} fill={colors[i]} fillOpacity={dimmed(r.x) ? DIM : 1} />
            ))}
            {names.length === 1 && <LabelList dataKey={n} position={horizontal ? 'right' : 'top'} formatter={(v: unknown) => formatValue(Number(v))} style={{ fill: 'var(--ink)', fontSize: 11 }} />}
          </Bar>
        ))}
        {zoom && !horizontal && rows.length > BRUSH_FROM && <Brush dataKey="x" height={24} stroke="var(--muted)" tickFormatter={tickFormat} />}
      </BarChart>
    </ResponsiveContainer>,
    horizontal ? tall : undefined,
  )
}
