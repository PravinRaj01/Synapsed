import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { describeCross, FIELD_LABEL, FILTER_FIELDS, FIXED_OPTIONS, pageFilterCount, valueLabel, type Cross, type Filter, type FilterField, type Page } from '@/lib/dashboard'
import type { components } from '@/api/schema'

type Facets = components['schemas']['FacetsOut']

/** The values a filter on `field` can offer: fixed ones for sentiment, kind and severity, the campaign's own for the rest. */
export function optionsFor(field: FilterField, facets: Facets | undefined): string[] {
  if (FIXED_OPTIONS[field]) return FIXED_OPTIONS[field]!
  if (!facets) return []
  return { theme: facets.themes, segment: facets.segments, use_case: facets.use_cases, source_type: facets.source_types, language: facets.languages }[field as 'theme'] ?? []
}

/** Names the campaign wrote itself keep their spelling; the fixed words are tidied ("pain_point" as "Pain point"). */
export const optionLabel = (field: FilterField, option: string) => (field === 'theme' || field === 'segment' || field === 'use_case' ? option : valueLabel(option))

const pill = 'inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent'

/** One filter: a button that opens a checklist of values. Several ticked means "any of these". */
export function FilterMenu({ field, options, selected, onChange }: { field: FilterField; options: string[]; selected: string[]; onChange: (values: string[]) => void }) {
  const has = (option: string) => selected.includes(option.toLowerCase())
  const toggle = (option: string) => onChange(has(option) ? selected.filter((v) => v !== option.toLowerCase()) : [...selected, option.toLowerCase()])
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={`Filter by ${FIELD_LABEL[field].toLowerCase()}${selected.length ? `, ${selected.length} chosen` : ''}`} className={cn(pill, selected.length ? 'border-accent bg-accent-tint text-ink' : 'border-line bg-card text-muted hover:text-ink')}>
        {FIELD_LABEL[field]}
        {selected.length > 0 && <span className="rounded-full bg-accent px-1.5 text-xs text-white tabular-nums">{selected.length}</span>}
        <ChevronDown className="size-3.5" aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={12} className="anim-menu z-50 max-h-80 min-w-52 overflow-y-auto rounded-card border border-line bg-card p-2 shadow-lift">
          {options.length === 0 && <p className="px-3 py-2 text-sm text-muted">Nothing to choose from yet.</p>}
          {options.map((option) => (
            <Menu.CheckboxItem key={option} checked={has(option)} onCheckedChange={() => toggle(option)} onSelect={(e) => e.preventDefault()} className="relative flex cursor-pointer items-center rounded-inner py-2 pr-3 pl-8 text-sm text-ink outline-none data-[highlighted]:bg-inner">
              <Menu.ItemIndicator className="absolute left-2.5"><Check className="size-4 text-accent" aria-hidden /></Menu.ItemIndicator>
              {optionLabel(field, option)}
            </Menu.CheckboxItem>
          ))}
          {selected.length > 0 && (
            <>
              <Menu.Separator className="my-1 h-px bg-line" />
              <Menu.Item onSelect={() => onChange([])} className="cursor-pointer rounded-inner px-3 py-2 text-sm text-muted outline-none data-[highlighted]:bg-inner">Clear {FIELD_LABEL[field].toLowerCase()}</Menu.Item>
            </>
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Replace the filter on `field` (an empty list removes it). */
export function withFilter(filters: Filter[], field: FilterField, values: string[]): Filter[] {
  const rest = filters.filter((f) => f.field !== field)
  return values.length ? [...rest, { field, values }] : rest
}
export const valuesOf = (filters: Filter[], field: FilterField) => filters.find((f) => f.field === field)?.values ?? []

type BarProps = {
  page: Page
  facets: Facets | undefined
  onChange: (page: Page) => void
  cross: Cross | null
  onClearCross: () => void
}

const dateInput = 'h-9 rounded-full border border-line bg-card px-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The filters every chart on the page obeys, and the chip for what was clicked in a chart. Sticks under the header. */
export function FilterBar({ page, facets, onChange, cross, onClearCross }: BarProps) {
  const count = pageFilterCount(page)
  return (
    <div role="group" aria-label="Filters for every chart" className="sticky top-[var(--header-h)] z-30 -mx-4 border-b border-line/60 bg-canvas/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6">
      <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        <span className="shrink-0 text-xs font-medium text-muted">Filter</span>
        {FILTER_FIELDS.map((field) => (
          <FilterMenu key={field} field={field} options={optionsFor(field, facets)} selected={valuesOf(page.filters, field)} onChange={(values) => onChange({ ...page, filters: withFilter(page.filters, field, values) })} />
        ))}
        <div className="flex shrink-0 items-center gap-1.5">
          <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
            Dated from
            <input type="date" aria-label="Dated from" title="The date in the sheet's date column, or the day it was analysed" value={page.since ?? ''} min={facets?.first_at?.slice(0, 10)} max={page.until ?? facets?.last_at?.slice(0, 10)} onChange={(e) => onChange({ ...page, since: e.target.value || null })} className={dateInput} />
          </label>
          <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
            to
            <input type="date" aria-label="Dated to" title="The date in the sheet's date column, or the day it was analysed" value={page.until ?? ''} min={page.since ?? facets?.first_at?.slice(0, 10)} max={facets?.last_at?.slice(0, 10)} onChange={(e) => onChange({ ...page, until: e.target.value || null })} className={dateInput} />
          </label>
        </div>
        {count > 0 && (
          <button type="button" onClick={() => onChange({ ...page, filters: [], since: null, until: null })} className="shrink-0 rounded-full px-3 py-1.5 text-sm text-accent hover:underline">
            Clear filters
          </button>
        )}
      </div>
      {cross && (
        <p className="mt-1.5 flex items-center gap-2 text-xs text-muted" role="status">
          Showing only {describeCross(cross)} in the other charts
          <button type="button" onClick={onClearCross} aria-label="Stop filtering the other charts" className="grid size-5 place-items-center rounded-full bg-inner text-ink hover:bg-line">
            <X className="size-3" aria-hidden />
          </button>
        </p>
      )}
    </div>
  )
}
