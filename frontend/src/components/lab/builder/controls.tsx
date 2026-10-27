import { Search } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { inputClass } from '@/components/ui/Field'
import { cn } from '@/lib/cn'

const compact = `${inputClass} h-10`

export function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="text-xs font-medium text-muted">{label}</legend>
      {children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </fieldset>
  )
}

export function SelectField<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string }[] }) {
  return (
    <label className="block text-xs font-medium text-muted">
      {label}
      <select className={cn(compact, 'mt-1')} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

/** A number, or blank for "use the default" (reported as null). With allowBlank off, a blank box is left alone until the person types a number. */
export function NumberField({ label, value, onChange, min, max, step = 1, placeholder = 'Default', hint, allowBlank = true }: { label: string; value: number | null | undefined; onChange: (value: number | null) => void; min: number; max: number; step?: number; placeholder?: string; hint?: string; allowBlank?: boolean }) {
  const [text, setText] = useState(value == null ? '' : String(value))
  const typing = useRef(false)
  useEffect(() => {
    if (!typing.current) setText(value == null ? '' : String(value)) // follow outside changes, but never fight the person mid-keystroke
  }, [value])
  return (
    <label className="block text-xs font-medium text-muted">
      {label}
      <input
        type="number"
        inputMode="decimal"
        className={cn(compact, 'mt-1')}
        value={text}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        onFocus={() => (typing.current = true)}
        onBlur={() => {
          typing.current = false
          setText(value == null ? '' : String(value)) // show what was kept (a number out of range is pulled back in)
        }}
        onChange={(e) => {
          const next = e.target.value
          setText(next)
          if (next === '') return allowBlank ? onChange(null) : undefined
          const n = Number(next)
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
        }}
      />
      {hint && <span className="mt-1 block font-normal">{hint}</span>}
    </label>
  )
}

export function DateField({ label, value, onChange, min, max }: { label: string; value: string | null | undefined; onChange: (value: string | null) => void; min?: string | null; max?: string | null }) {
  return (
    <label className="block text-xs font-medium text-muted">
      {label}
      <input type="date" className={cn(compact, 'mt-1')} value={value ?? ''} min={min ?? undefined} max={max ?? undefined} onChange={(e) => onChange(e.target.value || null)} />
    </label>
  )
}

export function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (checked: boolean) => void; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  )
}

/** Several of a list ticked. Nothing ticked means "no rule" for that field. */
export function CheckList<T extends string | number>({ label, options, value, onChange, empty = 'Nothing to choose from yet.', hint }: { label: string; options: { value: T; label: string }[]; value: T[] | undefined; onChange: (value: T[]) => void; empty?: string; hint?: string }) {
  const chosen = value ?? []
  const [query, setQuery] = useState('')
  const searchable = options.length > 8
  const shown = searchable && query.trim() ? options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase())) : options
  return (
    <Group label={label} hint={hint}>
      {options.length === 0 ? (
        <p className="text-xs text-muted">{empty}</p>
      ) : (
        <div className="space-y-2">
          {searchable && (
            <label className="relative block">
              <span className="sr-only">Search {label.toLowerCase()}</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted" aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className={cn(compact, 'pl-9')} />
            </label>
          )}
          <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-inner bg-inner p-2.5">
          {shown.length === 0 && <p className="text-xs text-muted">Nothing matches.</p>}
          {shown.map((o) => (
            <Check key={String(o.value)} label={o.label} checked={chosen.includes(o.value)} onChange={(on) => onChange(on ? [...chosen, o.value] : chosen.filter((v) => v !== o.value))} />
          ))}
          </div>
        </div>
      )}
    </Group>
  )
}
