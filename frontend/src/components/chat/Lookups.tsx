import { ChartColumn, DatabaseSearch } from 'lucide-react'
import { lookedUp, toolWords, type ToolUse } from '@/lib/chat'

/** "Looked up: 2 searches, theme stats", above an answer the model checked against campaign data. Nothing otherwise. */
export function LookedUp({ uses }: { uses: ToolUse[] }) {
  const looked = lookedUp(uses)
  if (!looked) return null
  return (
    <p className="mb-1 flex items-start gap-1.5 text-xs font-medium text-muted" data-testid="looked-up">
      <DatabaseSearch className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Looked up: {looked}
    </p>
  )
}

/** Below an answer whose figures were computed, not quoted: says where they came from, since there is no quote to open. */
export function DataNote({ tools }: { tools: string[] }) {
  if (tools.length === 0) return null
  return (
    <p className="mt-3 flex items-start gap-1.5 border-t border-line pt-3 text-xs text-muted">
      <ChartColumn className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>The figures come from campaign data ({tools.map((t) => toolWords(t)).join(', ')}), so they have no quote to open.</span>
    </p>
  )
}
