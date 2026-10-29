import { Sparkles } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { inputClass } from '@/components/ui/Field'
import { SUGGESTED_PROMPTS, type PromptChart } from '@/lib/charts'
import { useChartFromPrompt } from '@/lib/insights'

/**
 * Ask for a chart in words, at the top of the studio. The model only picks what to group by and measure; the server
 * runs the query on your data. The new chart lands in the top left of the dashboard.
 */
export function AskBar({ campaignId, onAdd, disabled }: { campaignId: string; onAdd: (chart: PromptChart, prompt: string) => void; disabled?: boolean }) {
  const make = useChartFromPrompt(campaignId)
  const [prompt, setPrompt] = useState('')
  const box = useRef<HTMLInputElement>(null)

  async function submit(text: string) {
    const trimmed = text.trim()
    if (trimmed.length < 3 || make.isPending || disabled) return
    try {
      onAdd(await make.mutateAsync(trimmed), trimmed)
      setPrompt('')
    } catch {
      /* the message is shown from make.error below */
    }
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void submit(prompt)
  }

  return (
    <section aria-label="Ask for a chart" className="rounded-card border border-line bg-card p-4 shadow-card">
      <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <span className="hidden size-10 shrink-0 place-items-center rounded-full bg-accent-tint text-accent sm:grid"><Sparkles className="size-5" aria-hidden /></span>
        <input ref={box} aria-label="Describe the chart you want" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ask for a chart: negative sentiment by segment as a stacked bar" maxLength={300} className={`${inputClass} flex-1`} />
        <Button type="submit" variant="accent" loading={make.isPending} disabled={prompt.trim().length < 3 || disabled}>Make chart</Button>
      </form>
      <ul className="mt-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" aria-label="Suggestions">
        {SUGGESTED_PROMPTS.map((s) => (
          <li key={s} className="shrink-0">
            <button type="button" disabled={make.isPending || disabled} onClick={() => {
                setPrompt(s) // fill the box so it can be changed, then sent with Enter or Make chart
                box.current?.focus()
              }} className="rounded-full bg-inner px-3 py-1.5 text-xs text-ink transition-colors hover:bg-line disabled:opacity-50">
              {s}
            </button>
          </li>
        ))}
      </ul>
      {make.isError && <p role="alert" className="mt-3 rounded-inner bg-negative-tint px-4 py-3 text-sm text-negative">{make.error.message}</p>}
      <p className="mt-2 text-xs text-muted">Built from your data, never invented. Drag a chart by its grip, resize it from the corner, click a bar to filter the others.</p>
    </section>
  )
}
