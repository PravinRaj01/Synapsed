/** "Step N of M" with a bar, so people see how much is left. The bar shows steps finished, so it starts nearly empty. */
export function StepProgress({ step, total, label }: { step: number; total: number; label: string }) {
  const done = Math.round(((step - 1) / total) * 100)
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-semibold tracking-wide text-accent uppercase">Step {step} of {total}</span>
        <span className="text-muted">{done}% done</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={done} className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(done, 6)}%` }} />
      </div>
    </div>
  )
}
