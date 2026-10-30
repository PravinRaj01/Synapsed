import { FileAudio, FileText, Globe, Table2, type LucideIcon } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { MAX_MEDIA_MB } from '@/lib/vaultLogic'

const SOURCES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: FileText, title: 'Documents and notes', text: 'Text, Markdown, JSON and PDF. Scanned pages and screenshots are read from the picture.' },
  { icon: FileAudio, title: 'Recordings', text: `Audio and video are turned into text first. Each file can be up to ${MAX_MEDIA_MB} MB.` },
  { icon: Table2, title: 'Tickets and surveys', text: 'CSV or Excel exports: choose the column that holds the answers. Or paste text straight in.' },
  { icon: Globe, title: 'Web research', text: 'Search the web, Hacker News or a GitHub repository\'s issues for a topic, and each result becomes a source for you to review.' },
]

/** What can be added to the Vault, for the moment it is empty. */
export function SupportedSources() {
  return (
    <Card role="region" aria-labelledby="supported-sources">
      <h2 id="supported-sources" className="text-base font-semibold text-ink">What you can add</h2>
      <p className="mt-0.5 text-sm text-muted">Personal details are hidden in every one of these before anything is analysed.</p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {SOURCES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-accent"><Icon className="size-4" aria-hidden /></span>
            <div>
              <p className="text-sm font-medium text-ink">{title}</p>
              <p className="mt-0.5 text-xs text-muted">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}
