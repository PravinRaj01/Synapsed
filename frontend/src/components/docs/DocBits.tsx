import { Link } from 'react-router'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** A link to another docs page. */
export const DocLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={`/docs/${to}`} className="font-medium text-accent hover:underline">{children}</Link>
)

/** Numbered steps with "Step n of N", so a walk-through always shows what is left. */
export function Steps({ items }: { items: { title: string; text: ReactNode }[] }) {
  return (
    <ol className="space-y-3">
      {items.map((s, i) => (
        <li key={s.title} className="rounded-inner border border-line bg-inner p-4">
          <p className="text-xs font-medium text-muted">Step {i + 1} of {items.length}</p>
          <p className="mt-1 text-sm font-semibold text-ink">{s.title}</p>
          <div className="mt-1 text-sm text-muted">{s.text}</div>
        </li>
      ))}
    </ol>
  )
}

/** A short aside: something to know before you go on. */
export const Note = ({ title = 'Good to know', children }: { title?: string; children: ReactNode }) => (
  <aside className="rounded-inner border border-line border-l-4 border-l-accent bg-inner px-4 py-3 text-sm text-ink">
    <p className="font-medium">{title}</p>
    <div className="mt-1 text-muted">{children}</div>
  </aside>
)

/** A small reference table. */
export function Facts({ head, rows, className }: { head: string[]; rows: ReactNode[][]; className?: string }) {
  return (
    <div className={cn('overflow-x-auto rounded-inner border border-line', className)}>
      <table className="w-full text-left text-sm">
        <thead className="bg-inner text-xs text-muted">
          <tr>{head.map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j} className={cn('px-3 py-2 align-top', j === 0 ? 'font-medium text-ink' : 'text-muted')}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
