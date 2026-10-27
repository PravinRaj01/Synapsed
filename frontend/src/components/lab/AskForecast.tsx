import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { inputClass } from '@/components/ui/Field'
import { useInterpretForecast, type ForecastChoice } from '@/lib/scenario'

const EXAMPLES = ['How are enterprise complaints trending over the next two months?', 'Business impact of our biggest theme next month']

/**
 * Describe the forecast you want in a sentence. The settings it was understood as are handed back (and shown), so the
 * person can see and correct them with the usual controls; nothing is forecast here.
 */
export function AskForecast({ campaignId, onChoice, disabled = false }: { campaignId: string; onChoice: (choice: ForecastChoice) => void; disabled?: boolean }) {
  const [prompt, setPrompt] = useState('')
  const [understood, setUnderstood] = useState<string | null>(null)
  const ask = useInterpretForecast(campaignId)
  const ready = prompt.trim().length >= 5 && !ask.isPending && !disabled

  const submit = () => {
    if (!ready) return
    setUnderstood(null)
    ask.mutate(prompt.trim(), {
      onSuccess: (choice) => {
        setUnderstood(choice.summary)
        onChoice(choice)
      },
    })
  }

  return (
    <div className="space-y-2">
      <label className="block text-xs font-medium text-muted">
        Or ask in words
        <div className="mt-1 flex gap-2">
          <input
            className={`${inputClass} h-10`}
            value={prompt}
            maxLength={300}
            disabled={disabled}
            placeholder={EXAMPLES[0]}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submit()
              }
            }}
          />
          <Button size="sm" type="button" onClick={submit} loading={ask.isPending} disabled={!ready} className="shrink-0"><Sparkles className="size-3.5" aria-hidden /> Set up</Button>
        </div>
      </label>
      {understood && <p role="status" className="text-xs text-ink">Understood as: {understood}. Change any of it below.</p>}
      {ask.isError && <p role="alert" className="text-xs text-negative">{ask.error.message}</p>}
    </div>
  )
}
