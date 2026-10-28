import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { AskForecast } from '../AskForecast'
import { inputClass } from '@/components/ui/Field'
import type { ChartSpec } from '@/lib/charts'
import { horizonChoices, METRIC_LABEL } from '@/lib/scenario'
import { useSegments, useSources, useThemes } from '@/lib/vault'
import { GROUPING_LABEL, groupingNumbers, groupingOf, type Full, type Grouping } from '@/lib/workflow/registry'
import { Check, CheckList, DateField, Group, NumberField, SelectField } from './controls'

export type FormProps<K extends 'source' | 'filter' | 'analyse' | 'themes' | 'chart' | 'roadmap' | 'forecast' | 'whatif'> = { campaignId: string; config: Full<K>; set: (config: Full<K>) => void }

const unique = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))].sort()
const word = (v: string) => v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ')

/** The sources and segments a campaign has, as the choices for Source and Filter. */
function useChoices(campaignId: string) {
  const sources = useSources(campaignId)
  const segments = useSegments(campaignId)
  const list = sources.data ?? []
  return {
    sources: list,
    segments: (segments.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    types: unique(list.map((s) => s.source_type)).map((v) => ({ value: v, label: word(v) })),
    languages: unique(list.map((s) => s.language)).map((v) => ({ value: v, label: v })),
  }
}

export function SourceForm({ campaignId, config, set }: FormProps<'source'>) {
  const { sources, segments, types, languages } = useChoices(campaignId)
  const mode = config?.mode ?? 'all'
  const usable = sources.filter((s) => s.status === 'approved')
  return (
    <div className="space-y-4">
      <SelectField label="Start from" value={mode} onChange={(m) => set({ ...config, mode: m })} options={[{ value: 'all', label: 'All approved sources' }, { value: 'pick', label: 'Sources I pick' }, { value: 'filter', label: 'Sources matching a rule' }]} />
      {mode === 'pick' && (
        <CheckList label="Sources" options={usable.map((s) => ({ value: s.id, label: `${s.title} (${word(s.source_type)})` }))} value={config.resource_ids} onChange={(resource_ids) => set({ ...config, resource_ids: resource_ids.slice(0, 200) })} empty="No approved sources yet. Add and approve some in the Vault." hint="Only approved sources can be analysed." />
      )}
      {mode === 'filter' && (
        <>
          <CheckList label="Customer segment" options={segments} value={config.segment_ids} onChange={(segment_ids) => set({ ...config, segment_ids })} empty="No segments yet." />
          <CheckList label="Source type" options={types} value={config.source_types} onChange={(source_types) => set({ ...config, source_types })} />
          <CheckList label="Language" options={languages} value={config.languages} onChange={(languages) => set({ ...config, languages })} />
        </>
      )}
    </div>
  )
}

export function FilterForm({ campaignId, config, set }: FormProps<'filter'>) {
  const { segments, types, languages } = useChoices(campaignId)
  const themes = useThemes(campaignId)
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">Keeps what matches every rule you set. A rule with nothing ticked is ignored.</p>
      <CheckList label="Customer segment" options={segments} value={config.segment_ids} onChange={(segment_ids) => set({ ...config, segment_ids })} empty="No segments yet." />
      <CheckList label="Source type" options={types} value={config.source_types} onChange={(source_types) => set({ ...config, source_types })} />
      <CheckList label="Language" options={languages} value={config.languages} onChange={(languages) => set({ ...config, languages })} />
      <CheckList label="Sentiment" options={(['positive', 'neutral', 'negative'] as const).map((v) => ({ value: v, label: word(v) }))} value={config.sentiments} onChange={(sentiments) => set({ ...config, sentiments })} />
      <CheckList label="Kind" options={[{ value: 'pain_point' as const, label: 'Pain point' }, { value: 'feature_request' as const, label: 'Feature request' }]} value={config.kinds} onChange={(kinds) => set({ ...config, kinds })} />
      <CheckList label="Severity" options={[1, 2, 3, 4, 5].map((v) => ({ value: v, label: String(v) }))} value={config.severities} onChange={(severities) => set({ ...config, severities })} />
      <CheckList label="Theme" options={(themes.data ?? []).map((t) => ({ value: t.id, label: t.label }))} value={config.theme_ids} onChange={(theme_ids) => set({ ...config, theme_ids })} empty="No themes yet: they appear after an analysis." />
      <div className="grid grid-cols-2 gap-3">
        <DateField label="Analysed from" value={config.since} max={config.until} onChange={(since) => set({ ...config, since })} />
        <DateField label="to" value={config.until} min={config.since} onChange={(until) => set({ ...config, until })} />
      </div>
    </div>
  )
}

const GROUPING_HINT: Record<Grouping, string> = {
  broader: 'Complaints that are fairly alike are merged into fewer, bigger themes.',
  balanced: 'The standard: similar complaints are grouped, clearly different ones stay apart.',
  stricter: 'Only very close complaints are merged, so you get more, narrower themes.',
  custom: 'This node was set up with exact numbers earlier. Pick one of the choices above to replace them.',
}

export function AnalyseForm({ config, set }: Omit<FormProps<'analyse'>, 'campaignId'>) {
  const c = config ?? {}
  const grouping = groupingOf(c)
  const options: { value: Grouping; label: string }[] = [
    ...(['broader', 'balanced', 'stricter'] as const).map((value) => ({ value, label: GROUPING_LABEL[value] })),
    ...(grouping === 'custom' ? [{ value: 'custom' as const, label: 'Custom (set earlier)' }] : []),
  ]
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">Analysing reads the new sources that reach this node and adds their pain points to the campaign's themes. It updates themes and scores for the whole campaign, and drafts roadmap cards unless you switch that off.</p>
      <SelectField label="Theme grouping" value={grouping} onChange={(g) => g !== 'custom' && set({ ...c, ...groupingNumbers(g) })} options={options} />
      <p className="-mt-2 text-xs text-muted">{GROUPING_HINT[grouping]} It applies to sources analysed from now on; themes already made are not regrouped.</p>
      <Check label="Update the roadmap" hint="Off leaves the roadmap exactly as it is." checked={c.roadmap !== false} onChange={(roadmap) => set({ ...c, roadmap })} />
    </div>
  )
}

export function ThemesForm({ config, set }: Omit<FormProps<'themes'>, 'campaignId'>) {
  return (
    <div className="space-y-4">
      <NumberField label="How many themes" allowBlank={false} min={1} max={30} value={config.limit} onChange={(limit) => set({ ...config, limit: limit ?? 8 })} placeholder="8" />
      <SelectField label="Rank by" value={config.measure ?? 'impact'} onChange={(measure) => set({ ...config, measure })} options={[{ value: 'impact', label: 'Impact (the theme score)' }, { value: 'insights', label: 'Number of mentions' }]} />
      <p className="-mt-2 text-xs text-muted">With every source and no rules, this is the campaign's own impact score (0 to 100). For a chosen set of sources it counts weighted pain points instead (severity x segment weight), since the 0 to 100 score only exists for the whole campaign.</p>
    </div>
  )
}

const DIMENSIONS: { value: ChartSpec['x']; label: string }[] = [
  { value: 'theme', label: 'Theme' }, { value: 'segment', label: 'Segment' }, { value: 'sentiment', label: 'Sentiment' }, { value: 'use_case', label: 'Use case' },
  { value: 'kind', label: 'Kind' }, { value: 'severity', label: 'Severity' }, { value: 'source_type', label: 'Source type' }, { value: 'language', label: 'Language' }, { value: 'week', label: 'Week' },
]

export function ChartForm({ config, set }: Omit<FormProps<'chart'>, 'campaignId'>) {
  const spec = config.spec
  const change = (patch: Partial<ChartSpec>) => set({ spec: { ...spec, ...patch } })
  return (
    <div className="space-y-4">
      <label className="block text-xs font-medium text-muted">Title
        <input className={`${inputClass} mt-1 h-10`} maxLength={120} value={spec.title ?? ''} onChange={(e) => change({ title: e.target.value || null })} />
      </label>
      <SelectField label="Chart type" value={spec.type} onChange={(type) => change({ type, split_by: type === 'pie' ? null : type === 'stacked_bar' ? (spec.split_by ?? (spec.x === 'sentiment' ? 'theme' : 'sentiment')) : spec.split_by })} options={[{ value: 'bar', label: 'Bar' }, { value: 'stacked_bar', label: 'Stacked bar' }, { value: 'pie', label: 'Pie' }, { value: 'line', label: 'Line' }]} />
      <SelectField label="Group by" value={spec.x} onChange={(x) => change({ x, split_by: spec.split_by === x ? null : spec.split_by })} options={DIMENSIONS} />
      <SelectField label="Measure" value={spec.y} onChange={(y) => change({ y })} options={[{ value: 'insights', label: 'Pain points and requests' }, { value: 'impact', label: 'Weighted pain points' }, { value: 'avg_severity', label: 'Average severity' }, { value: 'resources', label: 'Distinct sources' }]} />
      {spec.type !== 'pie' && (
        <SelectField label="Split by" value={spec.split_by ?? ''} onChange={(split) => change({ split_by: (split || null) as ChartSpec['split_by'] })} options={[{ value: '', label: 'No split' } as { value: ChartSpec['x'] | ''; label: string }, ...DIMENSIONS.filter((d) => d.value !== spec.x)]} />
      )}
      <NumberField label="Show at most" allowBlank={false} min={1} max={30} value={spec.limit} onChange={(limit) => change({ limit: limit ?? 8 })} placeholder="8" />
      <p className="text-xs text-muted">The chart looks at the sources that reach it. Add a Filter node before it to narrow further.</p>
    </div>
  )
}

export function RoadmapForm({ config, set }: Omit<FormProps<'roadmap'>, 'campaignId'>) {
  return (
    <div className="space-y-4">
      <CheckList label="Show" options={[{ value: 'now' as const, label: 'Now' }, { value: 'next' as const, label: 'Next' }, { value: 'later' as const, label: 'Later' }]} value={config.horizons} onChange={(horizons) => set({ ...config, horizons })} />
      <NumberField label="At most" allowBlank={false} min={1} max={50} value={config.limit} onChange={(limit) => set({ ...config, limit: limit ?? 10 })} placeholder="10" />
    </div>
  )
}

export function ForecastForm({ campaignId, config, set }: FormProps<'forecast'>) {
  const themes = useThemes(campaignId)
  const segments = useSegments(campaignId)
  return (
    <div className="space-y-4">
      <AskForecast campaignId={campaignId} onChoice={(c) => set({ ...config, metric: c.metric, theme_id: c.theme_id, segment_id: c.segment_id, horizon_weeks: c.horizon_weeks })} />
      <SelectField label="Measure" value={config.metric ?? 'insights'} onChange={(metric) => set({ ...config, metric })} options={[{ value: 'insights', label: METRIC_LABEL.insights }, { value: 'impact', label: METRIC_LABEL.impact }]} />
      <SelectField label="Theme" value={config.theme_id ?? ''} onChange={(id) => set({ ...config, theme_id: id || null })} options={[{ value: '', label: 'All themes' }, ...(themes.data ?? []).map((t) => ({ value: t.id, label: t.label }))]} />
      <SelectField label="Customer segment" value={config.segment_id ?? ''} onChange={(id) => set({ ...config, segment_id: id || null })} options={[{ value: '', label: 'All segments' }, ...(segments.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
      <SelectField label="Look ahead" value={String(config.horizon_weeks ?? 4)} onChange={(h) => set({ ...config, horizon_weeks: Number(h) })} options={horizonChoices(config.horizon_weeks ?? 4).map((h) => ({ value: String(h), label: `${h} weeks` }))} />
      <Check label="Write a short summary" hint="Spends one model call each time it runs." checked={!!config.narrative} onChange={(narrative) => set({ ...config, narrative })} />
    </div>
  )
}

export function WhatIfForm({ campaignId, config, set }: FormProps<'whatif'>) {
  const themes = useThemes(campaignId)
  const segments = useSegments(campaignId)
  const weights = config.segment_weights ?? {}
  const extras = config.extra_insights ?? []
  const setWeight = (id: string, value: number | null) => {
    const next = { ...weights }
    if (value === null) delete next[id]
    else next[id] = Math.round(value * 10) / 10
    set({ ...config, segment_weights: next })
  }
  const setExtra = (i: number, patch: Partial<(typeof extras)[number]>) => set({ ...config, extra_insights: extras.map((e, k) => (k === i ? { ...e, ...patch } : e)) })
  return (
    <div className="space-y-5">
      <Group label="Count a segment more or less" hint="1 is the usual weight. Leave empty to keep it.">
        <div className="space-y-2">
          {(segments.data ?? []).length === 0 && <p className="text-xs text-muted">No segments yet.</p>}
          {(segments.data ?? []).map((s) => (
            <NumberField key={s.id} label={`${s.name} (now ${s.weight})`} min={0.1} max={20} step={0.1} placeholder="No change" value={weights[s.id] ?? null} onChange={(v) => setWeight(s.id, v)} />
          ))}
        </div>
      </Group>
      <Group label="Add pain points">
        <div className="space-y-3">
          {extras.map((e, i) => (
            <div key={i} className="space-y-2 rounded-inner bg-inner p-3">
              <SelectField label="About theme" value={e.theme_id} onChange={(theme_id) => setExtra(i, { theme_id })} options={[{ value: '', label: 'Choose a theme' }, ...(themes.data ?? []).map((t) => ({ value: t.id, label: t.label }))]} />
              <SelectField label="From segment" value={e.segment_id ?? ''} onChange={(id) => setExtra(i, { segment_id: id || null })} options={[{ value: '', label: 'Any segment' }, ...(segments.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
              <div className="grid grid-cols-2 gap-2">
                <NumberField label="How many" allowBlank={false} min={1} max={1000} value={e.count} placeholder="1" onChange={(count) => setExtra(i, { count: count ?? 1 })} />
                <NumberField label="Severity 1-5" min={1} max={5} value={e.severity} placeholder="Usual" onChange={(severity) => setExtra(i, { severity })} />
              </div>
              <Button size="sm" variant="ghost" onClick={() => set({ ...config, extra_insights: extras.filter((_, k) => k !== i) })}><Trash2 className="size-3.5" aria-hidden /> Remove</Button>
            </div>
          ))}
          {extras.length < 20 && (
            <Button size="sm" variant="secondary" onClick={() => set({ ...config, extra_insights: [...extras, { theme_id: '', segment_id: null, count: 5, severity: null }] })}><Plus className="size-3.5" aria-hidden /> Add a row</Button>
          )}
        </div>
      </Group>
      <Check label="Write a short summary" hint="Spends one model call each time it runs." checked={!!config.narrative} onChange={(narrative) => set({ ...config, narrative })} />
    </div>
  )
}
