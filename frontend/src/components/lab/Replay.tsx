import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { frameText, type StepEvent } from '@/lib/lab'
import type { useReplay } from '@/lib/useReplay'

/** Play, pause and step through the events of a run, with a slider and the sentence for the current event. */
export function Replay({ frames, labels, replay }: { frames: StepEvent[]; labels: Record<string, string>; replay: ReturnType<typeof useReplay> }) {
  const { step, setStep, playing, toggle, pause, speed, setSpeed } = replay
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-inner bg-inner px-4 py-3" role="group" aria-label="Replay">
      <div className="flex items-center gap-1">
        <Button size="sm" variant="secondary" onClick={() => { pause(); setStep(step - 1) }} disabled={step <= 0} aria-label="Previous step"><SkipBack className="size-4" aria-hidden /></Button>
        <Button size="sm" onClick={toggle} disabled={frames.length === 0} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          {playing ? 'Pause' : 'Play'}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => { pause(); setStep(step + 1) }} disabled={step >= frames.length} aria-label="Next step"><SkipForward className="size-4" aria-hidden /></Button>
      </div>
      <input
        type="range" min={0} max={frames.length} value={step} aria-label="Replay position" disabled={frames.length === 0}
        onChange={(e) => setStep(Number(e.target.value))} className="min-w-32 flex-1 accent-[var(--accent)]"
      />
      <label className="flex items-center gap-1.5 text-xs text-muted">
        Speed
        <select aria-label="Replay speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="rounded-full border border-line bg-card px-2 py-1 text-xs text-ink">
          <option value={1}>1x</option>
          <option value={4}>4x</option>
        </select>
      </label>
      <p role="status" className="basis-full text-xs text-muted">
        {frames.length === 0 ? 'This run has no steps to replay.' : <>Step {step} of {frames.length}: {frameText(frames[step - 1], labels)}</>}
      </p>
    </div>
  )
}
