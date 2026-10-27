import { Play, Square } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/ui/Button'
import type { Issue } from '@/lib/workflow/compile'
import type { useRun } from '@/lib/workflow/useRun'

type Run = ReturnType<typeof useRun>

/** Run and Stop (Ctrl+Enter runs), plus a quiet announcement of how the run is going for screen readers. */
export function RunControls({ run, canManage, issues }: { run: Run; canManage: boolean; issues: Issue[] }) {
  const errors = issues.filter((i) => i.level === 'error').length
  const blocked = !canManage || errors > 0 || run.previewing
  const why = !canManage ? 'Only an owner or PM can run a workflow.' : errors > 0 ? 'Fix the problems marked on the workflow first.' : run.previewing ? 'Loading what is already known…' : undefined
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !run.running && !blocked) {
        e.preventDefault()
        run.run()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [run, blocked])
  return (
    <>
      {run.running ? (
        <Button size="sm" variant="secondary" onClick={run.stop}><Square className="size-3.5" aria-hidden /> Stop</Button>
      ) : (
        <Button size="sm" disabled={blocked} onClick={run.run} title={why ?? 'Run the workflow (Ctrl+Enter)'}><Play className="size-3.5" aria-hidden /> Run</Button>
      )}
      <span role="status" aria-live="polite" className="sr-only">{run.announcement}</span>
    </>
  )
}
