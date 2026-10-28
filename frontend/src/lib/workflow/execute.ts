import type { AnalysisOptions, AnalysisOrigin, AnalysisOutcome } from '../analysis'
import type { RoadmapItem } from '../board'
import type { ChartResult, ChartSpec } from '../charts'
import type { Forecast, ForecastRequest, Scenario, ScenarioRequest } from '../scenario'
import type { RunSummary, Source, TraceEvent } from '../vaultLogic'
import { formatDuration } from '../lab'
import { stepLabel } from '../vaultLogic'
import { inputOf, runOrder, validate } from './compile'
import { withDefaults, type Doc, type WNode } from './registry'
import { filterSlice, hasPainPointRules, scopeIds, sliceSpec, sourceSlice, type Slice } from './slice'

export type Status = 'idle' | 'queued' | 'running' | 'done' | 'skipped' | 'error'

export type NodeResult =
  | { kind: 'slice'; count: number; slice: Slice; note?: string }
  | { kind: 'analysis'; summary: RunSummary | null; earlier: number; stopped?: AnalysisOutcome['stopped'] }
  | { kind: 'chart'; spec: ChartSpec; result: ChartResult | null }
  | { kind: 'themes'; rows: { label: string; value: number; mentions?: number }[]; measure: 'impact' | 'insights'; unit: ThemeUnit }
  | { kind: 'roadmap'; items: RoadmapItem[] }
  | { kind: 'forecast'; forecast: Forecast; scope: string[] | null }
  | { kind: 'whatif'; scenario: Scenario }

/** What a theme's number is: the campaign's 0-100 impact score, a count of mentions, or (for a chosen slice) severity x segment weight added up. */
export type ThemeUnit = 'impact' | 'mentions' | 'weighted'

export type NodeState = { status: Status; message?: string; log: string[]; result?: NodeResult }

export const IDLE: NodeState = { status: 'idle', log: [] }

/** Everything a run needs from the outside, so it can be tested without a server. */
export type Deps = {
  sources: () => Promise<Source[]>
  themes: () => Promise<{ id: string; label: string; business_impact?: number; frequency?: number }[]>
  analyse: (args: { ids: string[]; options?: AnalysisOptions; origin?: AnalysisOrigin; onTrace: (event: TraceEvent) => void; signal: AbortSignal }) => Promise<AnalysisOutcome>
  charts: (specs: ChartSpec[]) => Promise<ChartResult[]>
  roadmap: () => Promise<RoadmapItem[]>
  forecast: (body: ForecastRequest) => Promise<Forecast>
  whatif: (body: ScenarioRequest) => Promise<Scenario>
  /** The analysis changed the campaign's data: whatever is cached should be fetched again. */
  refresh: () => void
}

export type RunOptions = {
  workflowId?: string | null
  /** Show what is already there: no analysis, and no forecast or what-if (they cost the server real work). */
  preview?: boolean
  signal: AbortSignal
  update: (id: string, patch: (state: NodeState) => NodeState) => void
}

export type RunOutcome = 'done' | 'failed' | 'stopped' | 'invalid'

const ANALYSE_CHUNK = 200 // the most sources one request can name
const BATCH = 12 // the most charts one request can carry
const PARALLEL = 3

const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const OUTPUT_CHART = new Set(['chart', 'themes'])

/**
 * Run a workflow, node by node, in the browser (the server only does the small steps each node asks for). Source and
 * Filter work out their slice at once. Analyse runs on the slice's approved, not-yet-analysed sources, one run at a
 * time because the server allows one per campaign. Then the charts and theme lists go out as batches, and the roadmap,
 * forecast and what-if run a few at a time. A node that fails marks everything after it skipped; Stop (the signal)
 * marks whatever has not started skipped too.
 */
export async function runWorkflow(doc: Doc, deps: Deps, { workflowId, preview = false, signal, update }: RunOptions): Promise<RunOutcome> {
  if (validate(doc).some((i) => i.level === 'error')) return 'invalid'
  const order = runOrder(doc)
  const blocked = new Set<string>() // nodes that failed, or were skipped because something before them did
  const slices = new Map<string, Slice>()
  const themeRows = new Map<string, { label: string; value: number }[]>()
  let failed = false

  const set = (id: string, patch: Partial<NodeState>) => update(id, (s) => ({ ...s, ...patch }))
  const say = (id: string, line: string) => update(id, (s) => ({ ...s, log: [...s.log, line] }))
  const fail = (id: string, e: unknown) => {
    blocked.add(id)
    failed = true
    set(id, { status: 'error', message: messageOf(e) })
    say(id, `Failed: ${messageOf(e)}`)
  }
  const block = (id: string, why: string) => {
    blocked.add(id)
    set(id, { status: 'skipped', message: why })
  }
  for (const n of order) update(n.id, () => ({ status: 'queued', log: [] }))
  const stopped = () => signal.aborted

  let sources: Source[]
  let themes: Awaited<ReturnType<Deps['themes']>>
  try {
    ;[sources, themes] = await Promise.all([deps.sources(), deps.themes()])
  } catch (e) {
    for (const n of order) block(n.id, `Could not start: ${messageOf(e)}`)
    return 'failed'
  }
  /** Whether a slice is the whole campaign, so the campaign's own theme scores describe it exactly. */
  const wholeCampaign = (slice: Slice) => slice.ids.length > 0 && slice.ids.length === approvedCount && slice.filters.length === 0 && !slice.since && !slice.until
  const themeLabel = (id: string) => themes.find((t) => t.id === id)?.label
  const approvedCount = sources.filter((s) => s.status === 'approved').length
  const staged = sources.filter((s) => s.status === 'staged').length
  const feederOf = (n: WNode) => inputOf(doc, n.id)
  const sliceOf = (n: WNode): Slice | undefined => {
    // A node's slice is its own, or the one its input passes on (themes pass on their source's).
    for (let cur: WNode | undefined = feederOf(n); cur; cur = feederOf(cur)) {
      const s = slices.get(cur.id)
      if (s) return s
    }
    return undefined
  }

  // Stage 1: slices and analysis, in order.
  const outputs: WNode[] = []
  for (const n of order) {
    if (stopped()) break
    const feeder = feederOf(n)
    if (feeder && blocked.has(feeder.id)) {
      block(n.id, 'Skipped: the step before it did not finish.')
      continue
    }
    if (n.type === 'source' || n.type === 'filter') {
      set(n.id, { status: 'running' })
      const slice = n.type === 'source' ? sourceSlice(n.config, sources) : filterSlice(slices.get(feeder!.id)!, n.config, sources, themeLabel)
      slices.set(n.id, slice)
      const note = n.type === 'source' && staged ? `${plural(staged, 'source')} still waiting for approval in the Vault ${staged === 1 ? 'was' : 'were'} left out.` : undefined
      say(n.id, `${plural(slice.ids.length, 'source')} selected.`)
      if (note) say(n.id, note)
      set(n.id, { status: 'done', result: { kind: 'slice', count: slice.ids.length, slice, note }, message: slice.ids.length === 0 ? 'No sources match.' : undefined })
    } else if (n.type === 'analyse') {
      const slice = slices.get(feeder!.id)!
      const config = withDefaults(n)
      const byId = new Map(sources.map((s) => [s.id, s]))
      const todo = slice.ids.filter((id) => !byId.get(id)?.analyzed_at)
      const earlier = slice.ids.length - todo.length
      if (preview) {
        slices.set(n.id, slice)
        set(n.id, { status: 'skipped', message: 'Run to analyse', result: { kind: 'analysis', summary: null, earlier } })
        continue
      }
      if (todo.length === 0) {
        slices.set(n.id, slice)
        say(n.id, slice.ids.length ? `Nothing new to analyse: ${plural(earlier, 'source')} here ${earlier === 1 ? 'was' : 'were'} analysed earlier.` : 'There are no sources to analyse.')
        set(n.id, { status: 'skipped', message: slice.ids.length ? `Nothing new: ${earlier} analysed earlier` : 'No sources to analyse', result: { kind: 'analysis', summary: null, earlier } })
        continue
      }
      set(n.id, { status: 'running' })
      say(n.id, `Analysing ${plural(todo.length, 'source')}${earlier ? ` (${earlier} analysed earlier are left alone)` : ''}.`)
      const options: AnalysisOptions = { roadmap: config.roadmap, ...(config.join_similarity != null && { join_similarity: config.join_similarity }), ...(config.new_similarity != null && { new_similarity: config.new_similarity }), ...(config.agent_max_steps != null && { agent_max_steps: config.agent_max_steps }), ...(config.batch_size != null && { batch_size: config.batch_size }) }
      const origin = workflowId ? { workflow_id: workflowId, node_id: n.id } : undefined
      try {
        let last: AnalysisOutcome | null = null
        const totals: RunSummary[] = []
        for (let i = 0; i < todo.length && !stopped(); i += ANALYSE_CHUNK) {
          last = await deps.analyse({
            ids: todo.slice(i, i + ANALYSE_CHUNK), options, origin, signal,
            onTrace: (e) => {
              const label = stepLabel(e.node)
              if (label && e.status !== 'running') say(n.id, `${label}: ${e.status === 'error' ? 'failed' : 'done'}${e.latency_ms ? ` (${formatDuration(e.latency_ms)})` : ''}`)
            },
          })
          totals.push(last.summary)
        }
        deps.refresh()
        if (stopped()) {
          block(n.id, 'Stopped.')
          break
        }
        const summary = last?.summary ?? null
        if (summary && summary.failed > 0) say(n.id, `${plural(summary.failed, 'source')} could not be analysed.`)
        slices.set(n.id, slice)
        set(n.id, { status: 'done', result: { kind: 'analysis', summary, earlier, stopped: last?.stopped }, message: summary ? `${plural(summary.analysed, 'source')} analysed, ${plural(summary.insights, 'pain point')} found` : undefined })
      } catch (e) {
        if (stopped()) {
          block(n.id, 'Stopped.')
          break
        }
        deps.refresh()
        fail(n.id, e)
      }
    } else {
      outputs.push(n)
    }
  }

  // Stage 2: charts and theme lists, as one batch.
  const live = () => outputs.filter((n) => !blocked.has(n.id) && !(feederOf(n) && blocked.has(feederOf(n)!.id)))
  for (const n of outputs) if (feederOf(n) && blocked.has(feederOf(n)!.id) && !blocked.has(n.id)) block(n.id, 'Skipped: the step before it did not finish.')
  if (!stopped()) {
    const wanted: { node: WNode; spec: ChartSpec }[] = []
    for (const n of live().filter((x) => OUTPUT_CHART.has(x.type))) {
      const slice = sliceOf(n)!
      if (n.type === 'themes' && wholeCampaign(slice)) {
        // Every source, no rules: the campaign's own theme scores are exactly right, so no query is needed.
        const c = withDefaults(n as Extract<WNode, { type: 'themes' }>)
        const unit: ThemeUnit = c.measure === 'insights' ? 'mentions' : 'impact'
        const rows = themes
          .map((t) => ({ label: t.label, mentions: t.frequency ?? 0, value: unit === 'impact' ? Math.round(Number(t.business_impact ?? 0)) : (t.frequency ?? 0) }))
          .filter((r) => r.value > 0)
          .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
          .slice(0, c.limit)
        themeRows.set(n.id, rows)
        say(n.id, `${plural(rows.length, 'theme')} ranked by ${unit === 'impact' ? 'impact score' : 'mentions'}.`)
        set(n.id, { status: 'done', result: { kind: 'themes', rows, measure: c.measure, unit } })
        continue
      }
      const config = n.type === 'chart' ? n.config.spec : { type: 'bar', x: 'theme', y: withDefaults(n as Extract<WNode, { type: 'themes' }>).measure === 'insights' ? 'insights' : 'impact', filters: [], limit: withDefaults(n as Extract<WNode, { type: 'themes' }>).limit } as ChartSpec
      set(n.id, { status: 'running' })
      const spec = sliceSpec(config, slice, approvedCount)
      if (spec && 'error' in spec) {
        fail(n.id, new Error(spec.error))
      } else if (!spec) {
        say(n.id, slice.ids.length ? 'No pain points match this slice.' : 'There are no sources in this slice.')
        if (n.type === 'themes') themeRows.set(n.id, [])
        set(n.id, { status: 'done', message: 'Nothing to show', result: n.type === 'chart' ? { kind: 'chart', spec: config, result: null } : { kind: 'themes', rows: [], measure: withDefaults(n as Extract<WNode, { type: 'themes' }>).measure, unit: 'weighted' } })
      } else {
        wanted.push({ node: n, spec })
      }
    }
    for (let i = 0; i < wanted.length && !stopped(); i += BATCH) {
      const group = wanted.slice(i, i + BATCH)
      try {
        const results = await deps.charts(group.map((g) => g.spec))
        group.forEach(({ node, spec }, k) => {
          const result = results[k] ?? null
          if (node.type === 'chart') {
            say(node.id, 'Chart drawn.')
            set(node.id, { status: 'done', result: { kind: 'chart', spec, result } })
          } else {
            const rows = (result?.series[0]?.values ?? []).map((value, j) => ({ label: result!.x[j], value: Math.round(value) })).filter((r) => r.value > 0)
            themeRows.set(node.id, rows)
            say(node.id, `${plural(rows.length, 'theme')} ranked.`)
            set(node.id, { status: 'done', result: { kind: 'themes', rows, measure: withDefaults(node as Extract<WNode, { type: 'themes' }>).measure, unit: withDefaults(node as Extract<WNode, { type: 'themes' }>).measure === 'insights' ? 'mentions' : 'weighted' } })
          }
        })
      } catch (e) {
        for (const g of group) fail(g.node.id, e)
      }
    }
  }

  // Stage 3: roadmap, forecast and what-if, a few at a time (themes may feed the roadmap and what-if).
  if (!stopped()) {
    let roadmap: Promise<RoadmapItem[]> | null = null
    const jobs = live().filter((n) => !OUTPUT_CHART.has(n.type)).map((n) => async () => {
      if (stopped()) return
      const feeder = feederOf(n)
      if (feeder && blocked.has(feeder.id)) return block(n.id, 'Skipped: the step before it did not finish.')
      set(n.id, { status: 'running' })
      try {
        if (n.type === 'roadmap') {
          const c = withDefaults(n)
          roadmap ??= deps.roadmap()
          const slice = sliceOf(n)
          let labels: Set<string> | null = null
          if (feeder?.type === 'themes') {
            labels = new Set((themeRows.get(feeder.id) ?? []).map((r) => r.label))
          } else if (slice && !wholeCampaign(slice)) {
            // Only the themes found in the chosen sources: ask which those are (an empty slice has none, so ask nothing).
            const spec = slice.ids.length ? sliceSpec({ type: 'bar', x: 'theme', y: 'insights', filters: [], limit: 30 } as ChartSpec, slice, approvedCount) : null
            if (spec && 'error' in spec) throw new Error(spec.error)
            const found = spec ? (await deps.charts([spec]))[0] : null
            labels = new Set((found?.x ?? []).filter((_, i) => (found?.series[0]?.values[i] ?? 0) > 0))
          }
          const items = (await roadmap).filter((i) => c.horizons.includes(i.horizon) && (!labels || (i.theme !== null && labels.has(i.theme)))).sort((a, b) => b.ice_score - a.ice_score).slice(0, c.limit)
          say(n.id, `${plural(items.length, 'roadmap item')}${labels ? ' for the themes in these sources' : ''}.`)
          set(n.id, { status: 'done', result: { kind: 'roadmap', items } })
        } else if (preview && (n.type === 'forecast' || n.type === 'whatif')) {
          set(n.id, { status: 'idle', message: 'Run to compute' })
        } else if (n.type === 'forecast' || n.type === 'whatif') {
          const slice = sliceOf(n)!
          if (slice.ids.length === 0) {
            say(n.id, 'There are no sources in this slice.')
            set(n.id, { status: 'done', message: 'Nothing to show' }) // an empty list would mean every source, so nothing is asked
            return
          }
          const scope = scopeIds(slice, approvedCount)
          if (!Array.isArray(scope)) return fail(n.id, new Error(scope.error))
          say(n.id, scope.length ? `Using only the pain points quoted from ${plural(scope.length, 'source')}.` : 'Using every source.')
          if (hasPainPointRules(slice)) say(n.id, 'Rules about sentiment, severity, themes or dates do not apply here: only the sources are followed.')
          if (n.type === 'forecast') {
            const c = withDefaults(n)
            const forecast = await deps.forecast({ metric: c.metric, theme_id: c.theme_id, segment_id: c.segment_id, horizon_weeks: c.horizon_weeks, narrative: c.narrative, resource_ids: scope })
            set(n.id, { status: 'done', result: { kind: 'forecast', forecast, scope: scope.length ? scope : null } })
          } else {
            const scenario = await deps.whatif({ ...withDefaults(n), resource_ids: scope })
            set(n.id, { status: 'done', result: { kind: 'whatif', scenario } })
          }
        }
      } catch (e) {
        fail(n.id, e)
      }
    })
    const queue = [...jobs]
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await job()
    }))
  }

  if (stopped()) {
    for (const n of order) update(n.id, (s) => (s.status === 'queued' || s.status === 'running' ? { ...s, status: 'skipped', message: 'Stopped.' } : s))
    return 'stopped'
  }
  return failed ? 'failed' : 'done'
}
